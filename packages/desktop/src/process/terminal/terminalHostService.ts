/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Desktop terminal host: runs one shared PTY host for the Electron desktop
 * renderer (loopback HTTP/SSE with a random bearer token) and any WebUI
 * instances started from the desktop app (which reuse the same host and
 * authenticate browser clients with their WebUI session cookie).
 */

import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { TerminalHost, createTerminalRequestHandler, type TerminalRequestHandler } from '@aionui/web-host';

export type DesktopTerminalEndpoint = {
  port: number;
  token: string;
};

let terminalHost: TerminalHost | null = null;
let terminalServer: http.Server | null = null;
let terminalRequestHandler: TerminalRequestHandler | null = null;
let endpoint: DesktopTerminalEndpoint = { port: 0, token: '' };

export const getDesktopTerminalHost = (): TerminalHost | null => terminalHost;

export const getDesktopTerminalEndpoint = (): DesktopTerminalEndpoint => ({ ...endpoint });

/**
 * Start the loopback terminal server (idempotent). The shared TerminalHost is
 * also passed to WebUI instances so browser and desktop clients share sessions.
 */
export const ensureDesktopTerminalHost = async (): Promise<DesktopTerminalEndpoint> => {
  if (terminalServer && endpoint.port > 0) {
    return { ...endpoint };
  }

  if (!terminalHost) {
    terminalHost = new TerminalHost();
    process.once('exit', () => {
      try {
        terminalHost?.dispose();
      } catch {
        // Process is exiting; best effort cleanup.
      }
    });
  }

  const hostToken = randomBytes(24).toString('hex');
  terminalRequestHandler = createTerminalRequestHandler(terminalHost, { hostToken });

  const server = http.createServer((req, res) => {
    void terminalRequestHandler!(req, res)
      .then((handled) => {
        if (!handled && !res.writableEnded) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: false, code: 'NOT_FOUND', error: 'Not found' }));
        }
      })
      .catch((error: unknown) => {
        console.error('[Terminal] request handling failed:', error);
        if (!res.writableEnded) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ success: false, code: 'TERMINAL_ERROR', error: 'Terminal error' }));
        }
      });
  });
  server.on('clientError', (_error, socket) => {
    socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = address && typeof address !== 'string' ? address.port : 0;
  if (!port) {
    server.close();
    throw new Error('Desktop terminal server failed to bind a port');
  }

  terminalServer = server;
  endpoint = { port, token: hostToken };
  console.log(`[Terminal] Desktop terminal server listening on 127.0.0.1:${port}`);
  return { ...endpoint };
};

export const stopDesktopTerminalHost = async (): Promise<void> => {
  const server = terminalServer;
  terminalServer = null;
  terminalRequestHandler = null;
  endpoint = { port: 0, token: '' };
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
  terminalHost?.dispose();
  terminalHost = null;
};
