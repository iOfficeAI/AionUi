/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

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
  token: string;
};

export type TerminalStreamEvent =
  | { type: 'snapshot'; session: TerminalSessionInfo; output: string; seq: number }
  | { type: 'data'; data: string; seq: number }
  | { type: 'exit'; exitCode: number | null; signal: number | null; seq: number }
  | { type: 'removed' };

export type TerminalClientErrorCode =
  | 'TERMINAL_UNAVAILABLE'
  | 'TERMINAL_UNAUTHORIZED'
  | 'TERMINAL_NETWORK'
  | 'INVALID_CWD'
  | 'TOO_MANY_SESSIONS'
  | 'SESSION_NOT_FOUND'
  | (string & {});

export class TerminalClientError extends Error {
  readonly code: TerminalClientErrorCode;
  readonly status?: number;

  constructor(code: TerminalClientErrorCode, status?: number) {
    super(code);
    this.name = 'TerminalClientError';
    this.code = code;
    this.status = status;
  }
}

type TerminalWindow = Window & {
  electronAPI?: unknown;
  __terminalPort?: number;
  __terminalToken?: string;
};

const isDesktopRuntime = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean((window as TerminalWindow).electronAPI);
};

const getEndpoint = (): { baseUrl: string; hostToken: string } => {
  if (typeof window === 'undefined') return { baseUrl: '', hostToken: '' };
  const win = window as TerminalWindow;
  if (isDesktopRuntime()) {
    const port = win.__terminalPort ?? 0;
    return {
      baseUrl: port > 0 ? `http://127.0.0.1:${port}` : '',
      hostToken: win.__terminalToken ?? '',
    };
  }
  // WebUI browser: same-origin static-server handles /terminal/* directly.
  return { baseUrl: '', hostToken: '' };
};

type ApiEnvelope<T> = { success: boolean; data?: T; code?: string; error?: string };

type RequestOptions = {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  token?: string;
  admin?: boolean;
};

const request = async <T>(path: string, options: RequestOptions = {}): Promise<T> => {
  const { baseUrl, hostToken } = getEndpoint();
  if (isDesktopRuntime() && !baseUrl) {
    throw new TerminalClientError('TERMINAL_UNAVAILABLE');
  }

  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.admin) {
    if (isDesktopRuntime() && hostToken) headers['x-terminal-token'] = hostToken;
  } else if (options.token) {
    headers['x-terminal-token'] = options.token;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: baseUrl ? 'omit' : 'same-origin',
    });
  } catch {
    throw new TerminalClientError('TERMINAL_NETWORK');
  }

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.success) {
    if (response.status === 401 || response.status === 403) {
      throw new TerminalClientError('TERMINAL_UNAUTHORIZED', response.status);
    }
    if (response.status === 503 || payload?.code === 'TERMINAL_UNAVAILABLE') {
      throw new TerminalClientError('TERMINAL_UNAVAILABLE', response.status);
    }
    throw new TerminalClientError(payload?.code ?? `HTTP_${response.status}`, response.status);
  }

  return payload.data as T;
};

export const listTerminalSessions = (): Promise<TerminalSessionInfo[]> =>
  request<TerminalSessionInfo[]>('/terminal/sessions', { admin: true });

export type CreateTerminalSessionOptions = {
  cwd?: string;
  cols?: number;
  rows?: number;
  title?: string;
};

export const createTerminalSession = (options: CreateTerminalSessionOptions = {}): Promise<TerminalSessionInfo> =>
  request<TerminalSessionInfo>('/terminal/sessions', {
    method: 'POST',
    admin: true,
    body: options,
  });

export const removeTerminalSession = (session: TerminalSessionInfo): Promise<void> =>
  request<void>(`/terminal/sessions/${encodeURIComponent(session.id)}`, {
    method: 'DELETE',
    token: session.token,
  });

export const killTerminalSession = (session: TerminalSessionInfo): Promise<void> =>
  request<void>(`/terminal/sessions/${encodeURIComponent(session.id)}/kill`, {
    method: 'POST',
    token: session.token,
  });

export const sendTerminalInput = (session: TerminalSessionInfo, data: string): Promise<void> =>
  request<void>(`/terminal/sessions/${encodeURIComponent(session.id)}/input`, {
    method: 'POST',
    token: session.token,
    body: { data },
  });

export const resizeTerminalSession = (session: TerminalSessionInfo, cols: number, rows: number): Promise<void> =>
  request<void>(`/terminal/sessions/${encodeURIComponent(session.id)}/resize`, {
    method: 'POST',
    token: session.token,
    body: { cols, rows },
  });

export const buildTerminalStreamUrl = (session: TerminalSessionInfo): string => {
  const { baseUrl } = getEndpoint();
  return `${baseUrl}/terminal/sessions/${encodeURIComponent(session.id)}/stream?token=${encodeURIComponent(session.token)}`;
};

export type TerminalStreamHandlers = {
  onSnapshot: (session: TerminalSessionInfo, output: string) => void;
  onData: (chunk: string) => void;
  onExit: (exitCode: number | null, signal: number | null) => void;
  onRemoved?: () => void;
  onReconnecting?: () => void;
  onConnected?: () => void;
};

/** Subscribe to a session's SSE stream. Returns a disposer. */
export const connectTerminalStream = (session: TerminalSessionInfo, handlers: TerminalStreamHandlers): (() => void) => {
  const url = buildTerminalStreamUrl(session);
  const source = new EventSource(url);
  let finished = false;

  source.onopen = () => {
    handlers.onConnected?.();
  };
  source.onmessage = (event) => {
    try {
      const message = JSON.parse(event.data as string) as TerminalStreamEvent;
      if (message.type === 'snapshot') {
        handlers.onSnapshot(message.session, message.output);
      } else if (message.type === 'data') {
        handlers.onData(message.data);
      } else if (message.type === 'exit') {
        handlers.onExit(message.exitCode, message.signal);
      } else if (message.type === 'removed') {
        // Close explicitly: otherwise EventSource would reopen the stream and
        // poll a 404 for a deleted session forever.
        finished = true;
        source.close();
        handlers.onRemoved?.();
      }
    } catch {
      // Ignore malformed events.
    }
  };
  source.onerror = () => {
    if (!finished) handlers.onReconnecting?.();
  };

  return () => {
    finished = true;
    source.close();
  };
};
