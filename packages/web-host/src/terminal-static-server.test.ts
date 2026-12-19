/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startStaticServer, type StaticServerHandle } from './static-server.js';
import { TerminalHost, type PtyModuleLike } from './terminal-host.js';
import { createBackendCookieValidator, createTerminalRequestHandler } from './terminal-http.js';

const servers: http.Server[] = [];
const staticHandles: StaticServerHandle[] = [];
const hosts: TerminalHost[] = [];

const fakePty: PtyModuleLike = {
  spawn: () => ({
    pid: 1,
    write: () => undefined,
    resize: () => undefined,
    kill: () => undefined,
    onData: () => undefined,
    onExit: () => undefined,
  }),
};

const startMockBackend = async (): Promise<number> => {
  const server = http.createServer((req, res) => {
    if (req.url === '/api/auth/user' && req.headers.cookie?.includes('aionui-session=ok')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, user: { id: 'u1', username: 'admin' } }));
      return;
    }
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ success: false }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

afterEach(async () => {
  for (const handle of staticHandles.splice(0)) await handle.stop();
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const host of hosts.splice(0)) host.dispose();
});

describe('WebUI terminal routing and cookie auth', () => {
  it('serves /terminal/* from the terminal handler instead of the SPA fallback', async () => {
    const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-terminal-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>spa</title>');
    const backendPort = await startMockBackend();
    const host = new TerminalHost({ pty: fakePty, isDirectory: () => true, defaultCwd: '/tmp/project' });
    hosts.push(host);
    const handler = createTerminalRequestHandler(host, {
      validateRequest: createBackendCookieValidator(backendPort),
    });

    const handle = await startStaticServer({
      staticDir,
      backendPort,
      port: 0,
      terminalHandler: handler,
      allowRemote: false,
    });
    staticHandles.push(handle);

    const denied = await fetch(`${handle.localUrl}/terminal/sessions`);
    expect(denied.status).toBe(401);
    expect(await denied.json()).toMatchObject({ success: false, code: 'TERMINAL_UNAUTHORIZED' });

    const allowed = await fetch(`${handle.localUrl}/terminal/sessions`, {
      headers: { cookie: 'aionui-session=ok' },
    });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ success: true, data: [] });

    const created = await fetch(`${handle.localUrl}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'aionui-session=ok' },
      body: JSON.stringify({ cwd: '/tmp/project' }),
    });
    expect(created.status).toBe(201);
    const payload = (await created.json()) as { data: { id: string; token: string } };
    expect(payload.data.id).toBeTruthy();

    // Session endpoints authenticate with the per-session token instead of cookies.
    const input = await fetch(`${handle.localUrl}/terminal/sessions/${payload.data.id}/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': payload.data.token },
      body: JSON.stringify({ data: 'pwd\r' }),
    });
    expect(input.status).toBe(200);
  });

  it('returns 503 when the static server has no terminal handler', async () => {
    const staticDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-terminal-none-'));
    await fs.writeFile(path.join(staticDir, 'index.html'), '<!doctype html><title>spa</title>');
    const handle = await startStaticServer({ staticDir, backendPort: 1, port: 0 });
    staticHandles.push(handle);

    const res = await fetch(`${handle.localUrl}/terminal/sessions`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'TERMINAL_UNAVAILABLE' });
  });
});
