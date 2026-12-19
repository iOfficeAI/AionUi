/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  TerminalHostError,
  type TerminalHost,
  type TerminalStreamEvent,
  type TerminalSessionInfo,
} from './terminal-host.js';

export type TerminalHttpAuth = {
  /** Random bearer token exposed to the desktop renderer (localhost only). */
  hostToken?: string;
  /**
   * Validates a browser session for admin endpoints (list/create). The WebUI
   * implementation forwards the request Cookie header to aioncore's
   * `/api/auth/user` and rejects unauthenticated requests.
   */
  validateRequest?: (req: IncomingMessage) => boolean | Promise<boolean>;
};

export type TerminalRequestHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

const MAX_JSON_BODY_BYTES = 128 * 1024;
const SSE_HEARTBEAT_MS = 15_000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type,x-terminal-token',
  'Access-Control-Max-Age': '86400',
};

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  ...CORS_HEADERS,
};

const SSE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
  ...CORS_HEADERS,
};

const sendJson = (res: ServerResponse, status: number, payload: unknown): void => {
  if (res.writableEnded) return;
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(payload));
};

const sendSuccess = (res: ServerResponse, data: unknown, status = 200): void => {
  sendJson(res, status, { success: true, data });
};

const sendError = (res: ServerResponse, status: number, code: string, error: string): void => {
  sendJson(res, status, { success: false, code, error });
};

const readJsonBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;

    req.on('data', (chunk: Buffer | string) => {
      if (failed) return;
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > MAX_JSON_BODY_BYTES) {
        failed = true;
        reject(new TerminalHostError('PAYLOAD_TOO_LARGE', 'Request body too large', 413));
        req.resume();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => {
      if (failed) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
        );
      } catch {
        reject(new TerminalHostError('INVALID_JSON', 'Invalid JSON body', 400));
      }
    });
    req.on('error', (error) => {
      if (failed) return;
      failed = true;
      reject(error);
    });
  });

const getRequestToken = (req: IncomingMessage, url: URL): string => {
  const header = req.headers['x-terminal-token'];
  const headerValue = Array.isArray(header) ? header[0] : header;
  if (typeof headerValue === 'string' && headerValue.trim()) return headerValue.trim();
  return (url.searchParams.get('token') ?? '').trim();
};

const tokensEqual = (provided: string, expected: string): boolean => {
  if (!provided || !expected) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
};

const isAdminAuthorized = async (req: IncomingMessage, url: URL, auth: TerminalHttpAuth): Promise<boolean> => {
  const token = getRequestToken(req, url);
  if (auth.hostToken && tokensEqual(token, auth.hostToken)) return true;
  if (auth.validateRequest) {
    try {
      return (await auth.validateRequest(req)) === true;
    } catch {
      return false;
    }
  }
  return false;
};

const isSessionAuthorized = (
  req: IncomingMessage,
  url: URL,
  session: TerminalSessionInfo,
  auth: TerminalHttpAuth
): boolean => {
  const token = getRequestToken(req, url);
  if (tokensEqual(token, session.token)) return true;
  if (auth.hostToken && tokensEqual(token, auth.hostToken)) return true;
  return false;
};

const parsePositiveInt = (value: unknown, fallback: number | undefined): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return fallback;
};

const openStream = (req: IncomingMessage, res: ServerResponse, host: TerminalHost, sessionId: string): void => {
  const snapshot = host.snapshot(sessionId);
  res.writeHead(200, SSE_HEADERS);
  res.flushHeaders?.();

  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;

  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    unsubscribe?.();
    unsubscribe = null;
    if (!res.writableEnded) {
      try {
        res.end();
      } catch {
        // Socket already gone.
      }
    }
  };

  const writeEvent = (event: TerminalStreamEvent): void => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      cleanup();
    }
  };

  res.write('retry: 1500\n\n');
  writeEvent({
    type: 'snapshot',
    session: snapshot.session,
    output: snapshot.output,
    seq: snapshot.seq,
  });

  unsubscribe = host.subscribe(sessionId, (event) => {
    writeEvent(event);
    if (event.type === 'removed') cleanup();
  });

  heartbeat = setInterval(() => {
    if (closed || res.writableEnded) return;
    try {
      res.write(': keep-alive\n\n');
    } catch {
      cleanup();
    }
  }, SSE_HEARTBEAT_MS);

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);
};

/**
 * Builds the `/terminal/*` HTTP request handler shared by the desktop local
 * terminal server and the WebUI static server.
 */
export const createTerminalRequestHandler = (host: TerminalHost, auth: TerminalHttpAuth): TerminalRequestHandler => {
  return async (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return false;
    }
    if (url.pathname !== '/terminal' && !url.pathname.startsWith('/terminal/')) {
      return false;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return true;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    const segments = url.pathname
      .split('/')
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
    // ['terminal', 'sessions', ...rest]

    try {
      if (segments[0] !== 'terminal' || segments[1] !== 'sessions') {
        sendError(res, 404, 'NOT_FOUND', 'Unknown terminal endpoint');
        return true;
      }

      if (segments.length === 2) {
        if (!(await isAdminAuthorized(req, url, auth))) {
          sendError(res, 401, 'TERMINAL_UNAUTHORIZED', 'Authentication required');
          return true;
        }
        if (method === 'GET') {
          sendSuccess(res, host.list());
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const cwd = typeof body.cwd === 'string' ? body.cwd : undefined;
          const cols = parsePositiveInt(body.cols, undefined);
          const rows = parsePositiveInt(body.rows, undefined);
          const title = typeof body.title === 'string' ? body.title : undefined;
          const session = await host.createSession({ cwd, cols, rows, title });
          sendSuccess(res, session, 201);
          return true;
        }
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }

      const sessionId = segments[2] ?? '';
      const session = host.get(sessionId);
      if (!session) {
        sendError(res, 404, 'SESSION_NOT_FOUND', 'Terminal session not found');
        return true;
      }
      if (!isSessionAuthorized(req, url, session, auth)) {
        sendError(res, 401, 'TERMINAL_UNAUTHORIZED', 'Authentication required');
        return true;
      }

      if (segments.length === 3) {
        if (method === 'DELETE') {
          host.remove(sessionId);
          sendSuccess(res, null);
          return true;
        }
        sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        return true;
      }

      const action = segments[3];
      if (segments.length !== 4) {
        sendError(res, 404, 'NOT_FOUND', 'Unknown terminal endpoint');
        return true;
      }

      if (action === 'stream') {
        if (method !== 'GET') {
          sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        openStream(req, res, host, sessionId);
        return true;
      }

      if (action === 'input') {
        if (method !== 'POST') {
          sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        const body = await readJsonBody(req);
        if (typeof body.data !== 'string') {
          sendError(res, 400, 'INVALID_INPUT', 'Input data must be a string');
          return true;
        }
        host.write(sessionId, body.data);
        sendSuccess(res, null);
        return true;
      }

      if (action === 'resize') {
        if (method !== 'POST') {
          sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        const body = await readJsonBody(req);
        const cols = parsePositiveInt(body.cols, session.cols);
        const rows = parsePositiveInt(body.rows, session.rows);
        if (cols === undefined || rows === undefined) {
          sendError(res, 400, 'INVALID_INPUT', 'cols and rows are required');
          return true;
        }
        host.resize(sessionId, cols, rows);
        sendSuccess(res, null);
        return true;
      }

      if (action === 'kill') {
        if (method !== 'POST') {
          sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        host.kill(sessionId);
        sendSuccess(res, null);
        return true;
      }

      if (action === 'remove') {
        if (method !== 'POST' && method !== 'DELETE') {
          sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return true;
        }
        host.remove(sessionId);
        sendSuccess(res, null);
        return true;
      }

      sendError(res, 404, 'NOT_FOUND', 'Unknown terminal endpoint');
      return true;
    } catch (error) {
      if (error instanceof TerminalHostError) {
        sendError(res, error.status, error.code, error.message);
        return true;
      }
      const message = error instanceof Error ? error.message : String(error);
      sendError(res, 500, 'TERMINAL_ERROR', message);
      return true;
    }
  };
};

/**
 * Validate a WebUI browser request by forwarding its cookies to aioncore's
 * `/api/auth/user` endpoint. Works for both WebUI-auth and local-mode backends
 * (the browser always carries the login cookie after signing in).
 */
export const createBackendCookieValidator = (
  backendPort: number,
  backendHost = '127.0.0.1'
): ((req: IncomingMessage) => Promise<boolean>) => {
  return async (req) => {
    const cookie = req.headers.cookie;
    if (!cookie) return false;
    try {
      const response = await fetch(`http://${backendHost}:${backendPort}/api/auth/user`, {
        headers: { cookie },
      });
      if (!response.ok) return false;
      const payload = (await response.json()) as { success?: boolean; user?: unknown };
      return payload?.success === true && Boolean(payload.user);
    } catch {
      return false;
    }
  };
};
