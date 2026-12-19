/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type TerminalSessionStatus = 'running' | 'exited';

export type TerminalSessionInfo = {
  id: string;
  title: string;
  cwd: string;
  shell: string;
  createdAt: number;
  cols: number;
  rows: number;
  status: TerminalSessionStatus;
  exitCode: number | null;
  signal: number | null;
  /** Per-session bearer token required for stream/input/resize/kill/remove. */
  token: string;
};

export type TerminalStreamEvent =
  | { type: 'snapshot'; session: TerminalSessionInfo; output: string; seq: number }
  | { type: 'data'; data: string; seq: number }
  | { type: 'exit'; exitCode: number | null; signal: number | null; seq: number }
  | { type: 'removed' };

export type TerminalHostErrorCode =
  | 'TERMINAL_UNAVAILABLE'
  | 'INVALID_CWD'
  | 'SESSION_NOT_FOUND'
  | 'TOO_MANY_SESSIONS'
  | 'TERMINAL_SPAWN_FAILED'
  | 'INVALID_INPUT'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_JSON';

export class TerminalHostError extends Error {
  readonly code: TerminalHostErrorCode;
  readonly status: number;

  constructor(code: TerminalHostErrorCode, message?: string, status = 500) {
    super(message ?? code);
    this.name = 'TerminalHostError';
    this.code = code;
    this.status = status;
  }
}

/** Minimal structural slice of node-pty's IPty used by the host. */
export type PtyProcessLike = {
  pid: number;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: (signal?: string) => void;
  onData: (listener: (data: string) => void) => void;
  onExit: (listener: (event: { exitCode: number; signal?: number }) => void) => void;
};

export type PtyModuleLike = {
  spawn: (
    file: string,
    args: string[],
    options: {
      name?: string;
      cols?: number;
      rows?: number;
      cwd?: string;
      env?: Record<string, string | undefined>;
    }
  ) => PtyProcessLike;
};

export type TerminalHostOptions = {
  /** Injection seam for tests; defaults to dynamically loading node-pty. */
  pty?: PtyModuleLike;
  maxBufferChars?: number;
  maxSessions?: number;
  defaultCwd?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  shell?: { file: string; args: string[] };
  /** Test seam for cwd validation. */
  isDirectory?: (dirPath: string) => boolean;
};

export const TERMINAL_DEFAULT_COLS = 80;
export const TERMINAL_DEFAULT_ROWS = 24;
export const TERMINAL_MIN_COLS = 2;
export const TERMINAL_MAX_COLS = 500;
export const TERMINAL_MIN_ROWS = 1;
export const TERMINAL_MAX_ROWS = 300;

const DEFAULT_MAX_BUFFER_CHARS = 512 * 1024;
const DEFAULT_MAX_SESSIONS = 32;
const MAX_INPUT_CHARS = 1024 * 1024;

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
};

export const resolveDefaultShell = (
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (filePath: string) => boolean = fs.existsSync
): { file: string; args: string[] } => {
  const override = env.AIONUI_TERMINAL_SHELL?.trim();
  if (override) {
    return { file: override, args: [] };
  }
  if (platform === 'win32') {
    return { file: env.ComSpec || env.COMSPEC || 'cmd.exe', args: [] };
  }
  const envShell = env.SHELL?.trim();
  if (envShell && exists(envShell)) {
    return { file: envShell, args: [] };
  }
  const candidates = platform === 'darwin' ? ['/bin/zsh', '/bin/bash', '/bin/sh'] : ['/bin/bash', '/bin/sh'];
  for (const candidate of candidates) {
    if (exists(candidate)) return { file: candidate, args: [] };
  }
  return { file: '/bin/sh', args: [] };
};

type SessionRecord = {
  info: TerminalSessionInfo;
  pty: PtyProcessLike | null;
  chunks: string[];
  bufferChars: number;
  seq: number;
  subscribers: Set<(event: TerminalStreamEvent) => void>;
  removed: boolean;
  exitedAt?: number;
};

type NodePtyModule = {
  spawn: PtyModuleLike['spawn'];
};

const loadNodePty = async (): Promise<PtyModuleLike> => {
  try {
    const loaded = (await import('node-pty')) as unknown as { default?: NodePtyModule } & NodePtyModule;
    const mod = loaded.default ?? loaded;
    if (!mod || typeof mod.spawn !== 'function') {
      throw new Error('node-pty did not expose spawn()');
    }
    return mod;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new TerminalHostError('TERMINAL_UNAVAILABLE', `node-pty unavailable: ${detail}`, 503);
  }
};

/**
 * Owns interactive PTY sessions for one host process. Shared by the desktop
 * local server and the WebUI static server so both clients see the same
 * terminals per project folder.
 */
export class TerminalHost {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly maxBufferChars: number;
  private readonly maxSessions: number;
  private readonly defaultCwd: string;
  private readonly platform: NodeJS.Platform;
  private readonly pathImpl: typeof path.posix;
  private readonly env: NodeJS.ProcessEnv;
  private readonly shellOption?: { file: string; args: string[] };
  private readonly ptyOption?: PtyModuleLike;
  private readonly isDirectory: (dirPath: string) => boolean;
  private ptyModulePromise: Promise<PtyModuleLike> | null = null;
  private disposed = false;

  constructor(options: TerminalHostOptions = {}) {
    this.maxBufferChars = options.maxBufferChars ?? DEFAULT_MAX_BUFFER_CHARS;
    this.maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.defaultCwd = options.defaultCwd ?? os.homedir();
    this.platform = options.platform ?? process.platform;
    this.pathImpl = this.platform === 'win32' ? path.win32 : path.posix;
    this.env = options.env ?? process.env;
    this.shellOption = options.shell;
    this.ptyOption = options.pty;
    this.isDirectory =
      options.isDirectory ??
      ((dirPath: string) => {
        try {
          return fs.statSync(dirPath).isDirectory();
        } catch {
          return false;
        }
      });
  }

  private async getPty(): Promise<PtyModuleLike> {
    if (this.ptyOption) return this.ptyOption;
    if (!this.ptyModulePromise) {
      this.ptyModulePromise = loadNodePty().catch((error) => {
        this.ptyModulePromise = null;
        throw error;
      });
    }
    return this.ptyModulePromise;
  }

  private serialize(record: SessionRecord): TerminalSessionInfo {
    return { ...record.info };
  }

  private emit(record: SessionRecord, event: TerminalStreamEvent): void {
    for (const subscriber of Array.from(record.subscribers)) {
      try {
        subscriber(event);
      } catch {
        // A broken listener must not take down the PTY stream.
      }
    }
  }

  private appendOutput(record: SessionRecord, data: string): void {
    if (!data) return;
    record.chunks.push(data);
    record.bufferChars += data.length;

    while (record.bufferChars > this.maxBufferChars && record.chunks.length > 1) {
      const removed = record.chunks.shift();
      if (removed) record.bufferChars -= removed.length;
    }
    if (record.chunks.length === 1 && record.chunks[0].length > this.maxBufferChars) {
      const tail = record.chunks[0].slice(-this.maxBufferChars);
      record.chunks[0] = tail;
      record.bufferChars = tail.length;
    }

    record.seq += 1;
    this.emit(record, { type: 'data', data, seq: record.seq });
  }

  private dropExitedSessions(count: number): void {
    if (count <= 0) return;
    const exited = Array.from(this.sessions.values())
      .filter((record) => record.info.status === 'exited')
      .sort((a, b) => (a.exitedAt ?? a.info.createdAt) - (b.exitedAt ?? b.info.createdAt));
    for (const record of exited.slice(0, count)) {
      this.sessions.delete(record.info.id);
      record.subscribers.clear();
    }
  }

  async createSession(
    options: { cwd?: string; cols?: number; rows?: number; title?: string } = {}
  ): Promise<TerminalSessionInfo> {
    if (this.disposed) {
      throw new TerminalHostError('TERMINAL_UNAVAILABLE', 'Terminal host disposed', 503);
    }

    const pty = await this.getPty();

    const requestedCwd = typeof options.cwd === 'string' ? options.cwd.trim() : '';
    const cwd = this.pathImpl.resolve(requestedCwd || this.defaultCwd);
    if (!this.isDirectory(cwd)) {
      throw new TerminalHostError('INVALID_CWD', `Working directory does not exist: ${cwd}`, 400);
    }

    if (this.sessions.size >= this.maxSessions) {
      this.dropExitedSessions(this.sessions.size - this.maxSessions + 1);
      if (this.sessions.size >= this.maxSessions) {
        throw new TerminalHostError('TOO_MANY_SESSIONS', 'Too many terminal sessions are open', 429);
      }
    }

    const cols = clampInt(options.cols, TERMINAL_MIN_COLS, TERMINAL_MAX_COLS, TERMINAL_DEFAULT_COLS);
    const rows = clampInt(options.rows, TERMINAL_MIN_ROWS, TERMINAL_MAX_ROWS, TERMINAL_DEFAULT_ROWS);
    const shell = this.shellOption ?? resolveDefaultShell(this.platform, this.env);
    const env: Record<string, string | undefined> = {
      ...this.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    };

    let proc: PtyProcessLike;
    try {
      proc = pty.spawn(shell.file, shell.args, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new TerminalHostError('TERMINAL_SPAWN_FAILED', `Failed to spawn terminal: ${detail}`, 500);
    }

    const info: TerminalSessionInfo = {
      id: randomUUID(),
      title: options.title?.trim() || this.pathImpl.basename(cwd) || this.pathImpl.basename(shell.file) || 'terminal',
      cwd,
      shell: this.pathImpl.basename(shell.file),
      createdAt: Date.now(),
      cols,
      rows,
      status: 'running',
      exitCode: null,
      signal: null,
      token: randomBytes(24).toString('hex'),
    };
    const record: SessionRecord = {
      info,
      pty: proc,
      chunks: [],
      bufferChars: 0,
      seq: 0,
      subscribers: new Set(),
      removed: false,
    };
    this.sessions.set(info.id, record);

    proc.onData((data) => {
      if (record.removed) return;
      this.appendOutput(record, data);
    });
    proc.onExit(({ exitCode, signal }) => {
      if (record.removed || record.info.status === 'exited') return;
      record.pty = null;
      record.exitedAt = Date.now();
      record.info.status = 'exited';
      record.info.exitCode = typeof exitCode === 'number' ? exitCode : null;
      record.info.signal = typeof signal === 'number' ? signal : null;
      record.seq += 1;
      this.emit(record, {
        type: 'exit',
        exitCode: record.info.exitCode,
        signal: record.info.signal,
        seq: record.seq,
      });
    });

    return this.serialize(record);
  }

  list(): TerminalSessionInfo[] {
    return Array.from(this.sessions.values())
      .sort((a, b) => a.info.createdAt - b.info.createdAt)
      .map((record) => this.serialize(record));
  }

  get(id: string): TerminalSessionInfo | undefined {
    const record = this.sessions.get(id);
    return record ? this.serialize(record) : undefined;
  }

  snapshot(id: string): { session: TerminalSessionInfo; output: string; seq: number } {
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    return { session: this.serialize(record), output: record.chunks.join(''), seq: record.seq };
  }

  subscribe(id: string, listener: (event: TerminalStreamEvent) => void): () => void {
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    record.subscribers.add(listener);
    return () => {
      record.subscribers.delete(listener);
    };
  }

  write(id: string, data: string): void {
    if (typeof data !== 'string') {
      throw new TerminalHostError('INVALID_INPUT', 'Input must be a string', 400);
    }
    if (data.length > MAX_INPUT_CHARS) {
      throw new TerminalHostError('PAYLOAD_TOO_LARGE', 'Input too large', 413);
    }
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    if (!record.pty || record.info.status !== 'running') return;
    try {
      record.pty.write(data);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new TerminalHostError('INVALID_INPUT', `Unable to write input: ${detail}`, 500);
    }
  }

  resize(id: string, cols: number, rows: number): void {
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    const nextCols = clampInt(cols, TERMINAL_MIN_COLS, TERMINAL_MAX_COLS, record.info.cols);
    const nextRows = clampInt(rows, TERMINAL_MIN_ROWS, TERMINAL_MAX_ROWS, record.info.rows);
    record.info.cols = nextCols;
    record.info.rows = nextRows;
    if (!record.pty || record.info.status !== 'running') return;
    try {
      record.pty.resize(nextCols, nextRows);
    } catch {
      // Resizing an already-exited PTY can throw; the exit event settles state.
    }
  }

  kill(id: string): void {
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    if (!record.pty) return;
    try {
      record.pty.kill();
    } catch {
      // Process already exiting.
    }
  }

  remove(id: string): void {
    const record = this.sessions.get(id);
    if (!record) {
      throw new TerminalHostError('SESSION_NOT_FOUND', 'Terminal session not found', 404);
    }
    record.removed = true;
    this.sessions.delete(id);
    if (record.pty) {
      try {
        record.pty.kill();
      } catch {
        // Process already exiting.
      }
      record.pty = null;
    }
    const subscribers = Array.from(record.subscribers);
    record.subscribers.clear();
    for (const subscriber of subscribers) {
      try {
        subscriber({ type: 'removed' });
      } catch {
        // Listener already closed.
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const record of this.sessions.values()) {
      record.removed = true;
      if (record.pty) {
        try {
          record.pty.kill();
        } catch {
          // Best effort.
        }
        record.pty = null;
      }
      record.subscribers.clear();
    }
    this.sessions.clear();
  }
}
