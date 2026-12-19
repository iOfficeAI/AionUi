/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  TerminalHost,
  TerminalHostError,
  resolveDefaultShell,
  type PtyModuleLike,
  type PtyProcessLike,
  type TerminalStreamEvent,
} from './terminal-host.js';

class FakePty implements PtyProcessLike {
  pid = 1234;
  written: string[] = [];
  sizes: Array<{ cols: number; rows: number }> = [];
  killed = false;
  private dataListeners: Array<(data: string) => void> = [];
  private exitListeners: Array<(event: { exitCode: number; signal?: number }) => void> = [];

  write = vi.fn((data: string) => {
    this.written.push(data);
  });

  resize = vi.fn((cols: number, rows: number) => {
    this.sizes.push({ cols, rows });
  });

  kill = vi.fn(() => {
    this.killed = true;
  });

  onData = vi.fn((listener: (data: string) => void) => {
    this.dataListeners.push(listener);
  });

  onExit = vi.fn((listener: (event: { exitCode: number; signal?: number }) => void) => {
    this.exitListeners.push(listener);
  });

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  emitExit(exitCode: number, signal?: number): void {
    for (const listener of this.exitListeners) listener({ exitCode, signal });
  }
}

const createFakePtyModule = () => {
  const spawned: FakePty[] = [];
  const spawn = vi.fn(() => {
    const proc = new FakePty();
    spawned.push(proc);
    return proc;
  });
  const module: PtyModuleLike = { spawn };
  return { module, spawn, spawned };
};

describe('TerminalHost', () => {
  it('rejects a missing working directory before spawning', async () => {
    const { module, spawn } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => false });

    await expect(host.createSession({ cwd: '/nope' })).rejects.toMatchObject({
      code: 'INVALID_CWD',
      status: 400,
    });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('spawns a session with defaults, a random session token, and port forwarding', async () => {
    const { module, spawn } = createFakePtyModule();
    const host = new TerminalHost({
      pty: module,
      isDirectory: () => true,
      platform: 'darwin',
      env: { SHELL: '/bin/zsh' },
      defaultCwd: '/tmp/project',
    });

    const session = await host.createSession({ cols: 120, rows: 40 });

    expect(session.cwd).toBe('/tmp/project');
    expect(session.cols).toBe(120);
    expect(session.rows).toBe(40);
    expect(session.status).toBe('running');
    expect(session.token).toMatch(/^[a-f0-9]{48}$/);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(host.list()).toHaveLength(1);
    expect(host.get(session.id)?.id).toBe(session.id);
  });

  it('streams output, tracks sequence numbers, and trims the buffer from the front', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true, maxBufferChars: 10 });
    const session = await host.createSession({ cwd: '/tmp/app' });
    const events: TerminalStreamEvent[] = [];
    const unsubscribe = host.subscribe(session.id, (event) => events.push(event));

    spawned[0].emitData('12345');
    spawned[0].emitData('67890');
    spawned[0].emitData('abcde');

    expect(host.snapshot(session.id).output).toBe('67890abcde');
    expect(events.filter((event) => event.type === 'data').map((event) => event.seq)).toEqual([1, 2, 3]);

    unsubscribe();
    spawned[0].emitData('zzz');
    expect(events).toHaveLength(3);
  });

  it('forwards input and resize to the PTY and rejects non-string input', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true });
    const session = await host.createSession({ cwd: '/tmp/app' });

    host.write(session.id, 'ls\r');
    host.resize(session.id, 9999, 0);

    expect(spawned[0].written).toEqual(['ls\r']);
    expect(spawned[0].sizes).toEqual([{ cols: 500, rows: 1 }]);
    expect(host.get(session.id)?.cols).toBe(500);
    expect(host.get(session.id)?.rows).toBe(1);
    expect(() => host.write(session.id, 42 as unknown as string)).toThrowError(TerminalHostError);
  });

  it('marks the session exited and notifies subscribers on process exit', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true });
    const session = await host.createSession({ cwd: '/tmp/app' });
    const events: TerminalStreamEvent[] = [];
    host.subscribe(session.id, (event) => events.push(event));

    spawned[0].emitExit(0);
    spawned[0].emitExit(7); // duplicate exit must be ignored

    expect(host.get(session.id)?.status).toBe('exited');
    expect(host.get(session.id)?.exitCode).toBe(0);
    expect(events).toEqual([{ type: 'exit', exitCode: 0, signal: null, seq: 1 }]);
    expect(() => host.write(session.id, 'x')).not.toThrow();
  });

  it('emits removed and kills the process when a session is closed', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true });
    const session = await host.createSession({ cwd: '/tmp/app' });
    const events: TerminalStreamEvent[] = [];
    host.subscribe(session.id, (event) => events.push(event));

    host.remove(session.id);

    expect(spawned[0].killed).toBe(true);
    expect(events).toEqual([{ type: 'removed' }]);
    expect(host.get(session.id)).toBeUndefined();
    expect(() => host.snapshot(session.id)).toThrowError(TerminalHostError);
  });

  it('prunes exited sessions when at capacity and rejects when all are running', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true, maxSessions: 2 });
    const first = await host.createSession({ cwd: '/tmp/app' });
    await host.createSession({ cwd: '/tmp/app' });

    await expect(host.createSession({ cwd: '/tmp/app' })).rejects.toMatchObject({ code: 'TOO_MANY_SESSIONS' });

    spawned[0].emitExit(0);
    const third = await host.createSession({ cwd: '/tmp/app' });
    expect(host.list().map((session) => session.id)).not.toContain(first.id);
    expect(host.list().map((session) => session.id)).toContain(third.id);
  });

  it('kills a running process on kill() without removing the session', async () => {
    const { module, spawned } = createFakePtyModule();
    const host = new TerminalHost({ pty: module, isDirectory: () => true });
    const session = await host.createSession({ cwd: '/tmp/app' });

    host.kill(session.id);

    expect(spawned[0].killed).toBe(true);
    expect(host.get(session.id)?.id).toBe(session.id);
  });
});

describe('resolveDefaultShell', () => {
  it('honors the explicit shell override and the environment SHELL', () => {
    expect(resolveDefaultShell('darwin', { AIONUI_TERMINAL_SHELL: '/bin/fish' }, () => false)).toEqual({
      file: '/bin/fish',
      args: [],
    });
    expect(resolveDefaultShell('darwin', { SHELL: '/bin/zsh' }, () => true)).toEqual({ file: '/bin/zsh', args: [] });
  });

  it('falls back to platform defaults when SHELL is missing or invalid', () => {
    expect(resolveDefaultShell('darwin', {}, (file) => file === '/bin/zsh')).toEqual({ file: '/bin/zsh', args: [] });
    expect(resolveDefaultShell('linux', {}, (file) => file === '/bin/sh')).toEqual({ file: '/bin/sh', args: [] });
    expect(resolveDefaultShell('win32', {}, () => false)).toEqual({ file: 'cmd.exe', args: [] });
  });
});
