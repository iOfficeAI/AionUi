/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TerminalHost, type PtyModuleLike, type PtyProcessLike } from './terminal-host.js';
import { createTerminalRequestHandler } from './terminal-http.js';

class FakePty implements PtyProcessLike {
  pid = 1;
  written: string[] = [];
  sizes: Array<{ cols: number; rows: number }> = [];
  private dataListeners: Array<(data: string) => void> = [];
  private exitListeners: Array<(event: { exitCode: number; signal?: number }) => void> = [];

  write = vi.fn((data: string) => this.written.push(data));
  resize = vi.fn((cols: number, rows: number) => this.sizes.push({ cols, rows }));
  kill = vi.fn();
  onData = vi.fn((listener: (data: string) => void) => this.dataListeners.push(listener));
  onExit = vi.fn((listener: (event: { exitCode: number; signal?: number }) => void) =>
    this.exitListeners.push(listener)
  );

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  emitExit(exitCode: number): void {
    for (const listener of this.exitListeners) listener({ exitCode });
  }
}

const servers: http.Server[] = [];
const hosts: TerminalHost[] = [];

const startServer = async (hostToken: string) => {
  const spawned: FakePty[] = [];
  const pty: PtyModuleLike = {
    spawn: vi.fn(() => {
      const proc = new FakePty();
      spawned.push(proc);
      return proc;
    }),
  };
  const host = new TerminalHost({ pty, isDirectory: () => true, defaultCwd: '/tmp/project' });
  hosts.push(host);
  const handler = createTerminalRequestHandler(host, { hostToken });
  const server = http.createServer((req, res) => {
    void handler(req, res).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { baseUrl: `http://127.0.0.1:${port}`, hostToken, spawned, host };
};

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const host of hosts.splice(0)) host.dispose();
});

describe('terminal HTTP API', () => {
  it('requires the host token for listing and creating sessions', async () => {
    const { baseUrl } = await startServer('secret-token');

    const listRes = await fetch(`${baseUrl}/terminal/sessions`);
    expect(listRes.status).toBe(401);
    expect(await listRes.json()).toMatchObject({ success: false, code: 'TERMINAL_UNAUTHORIZED' });

    const createRes = await fetch(`${baseUrl}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': 'secret-token' },
      body: JSON.stringify({ cwd: '/tmp/project', cols: 90, rows: 30 }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { data: { id: string; token: string } };
    expect(created.data.token).toMatch(/^[a-f0-9]{48}$/);
  });

  it('supports input, resize, kill and remove using the session token', async () => {
    const { baseUrl, hostToken, spawned } = await startServer('secret-token');
    const createRes = await fetch(`${baseUrl}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': hostToken },
      body: JSON.stringify({ cwd: '/tmp/project' }),
    });
    const session = ((await createRes.json()) as { data: { id: string; token: string } }).data;
    const authHeaders = { 'Content-Type': 'application/json', 'x-terminal-token': session.token };

    const inputRes = await fetch(`${baseUrl}/terminal/sessions/${session.id}/input`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ data: 'echo hi\r' }),
    });
    expect(inputRes.status).toBe(200);
    expect(spawned[0].written).toEqual(['echo hi\r']);

    const resizeRes = await fetch(`${baseUrl}/terminal/sessions/${session.id}/resize`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ cols: 100, rows: 32 }),
    });
    expect(resizeRes.status).toBe(200);
    expect(spawned[0].sizes).toEqual([{ cols: 100, rows: 32 }]);

    const killRes = await fetch(`${baseUrl}/terminal/sessions/${session.id}/kill`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(killRes.status).toBe(200);
    expect(spawned[0].kill).toHaveBeenCalledTimes(1);

    const removeRes = await fetch(`${baseUrl}/terminal/sessions/${session.id}`, {
      method: 'DELETE',
      headers: { 'x-terminal-token': session.token },
    });
    expect(removeRes.status).toBe(200);
  });

  it('rejects session requests with the wrong token', async () => {
    const { baseUrl, hostToken } = await startServer('secret-token');
    const createRes = await fetch(`${baseUrl}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': hostToken },
      body: JSON.stringify({ cwd: '/tmp/project' }),
    });
    const session = ((await createRes.json()) as { data: { id: string } }).data;

    const res = await fetch(`${baseUrl}/terminal/sessions/${session.id}/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': 'wrong' },
      body: JSON.stringify({ data: 'x' }),
    });
    expect(res.status).toBe(401);
  });

  it('streams an SSE snapshot followed by live data events', async () => {
    const { baseUrl, hostToken, spawned } = await startServer('secret-token');
    const createRes = await fetch(`${baseUrl}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': hostToken },
      body: JSON.stringify({ cwd: '/tmp/project' }),
    });
    const session = ((await createRes.json()) as { data: { id: string; token: string } }).data;
    spawned[0].emitData('initial output\r\n');

    const controller = new AbortController();
    const streamRes = await fetch(
      `${baseUrl}/terminal/sessions/${session.id}/stream?token=${encodeURIComponent(session.token)}`,
      { signal: controller.signal }
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();

    const readUntil = async (needle: string): Promise<string> => {
      let text = '';
      for (let i = 0; i < 20 && !text.includes(needle); i += 1) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += decoder.decode(chunk.value, { stream: true });
      }
      return text;
    };

    const snapshotText = await readUntil('"type":"snapshot"');
    expect(snapshotText).toContain('initial output');

    spawned[0].emitData('live chunk\r\n');
    const liveText = await readUntil('"type":"data"');
    expect(liveText).toContain('live chunk');

    await reader.cancel();
    controller.abort();
  });

  it('answers CORS preflight requests for the desktop file:// renderer', async () => {
    const { baseUrl } = await startServer('secret-token');
    const res = await fetch(`${baseUrl}/terminal/sessions`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-headers')).toContain('x-terminal-token');
  });

  it('returns INVALID_CWD when the requested folder does not exist', async () => {
    const { baseUrl, hostToken } = await startServer('secret-token');
    hosts[0].dispose();
    // New host whose validator rejects every cwd.
    const host = new TerminalHost({
      pty: { spawn: vi.fn() },
      isDirectory: () => false,
    });
    hosts.push(host);
    const handler = createTerminalRequestHandler(host, { hostToken });
    const server = http.createServer((req, res) => void handler(req, res));
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const res = await fetch(`http://127.0.0.1:${port}/terminal/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-terminal-token': hostToken },
      body: JSON.stringify({ cwd: '/missing' }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, code: 'INVALID_CWD' });
    expect(baseUrl).toContain('http://');
  });
});
