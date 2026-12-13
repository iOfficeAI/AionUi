/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { IMcpServer } from '@/common/config/storage';
import type { McpRuntimeReloadEvent } from '@/common/adapter/ipcBridge';

type Listener<T> = (data: T) => void;

const {
  isElectronDesktopMock,
  openExternalUrlMock,
  mcpServiceMock,
  reloadStartListeners,
  reloadDoneListeners,
  stateChangedListeners,
} = vi.hoisted(() => {
  const startSet = new Set<Listener<McpRuntimeReloadEvent>>();
  const doneSet = new Set<Listener<McpRuntimeReloadEvent>>();
  const stateSet = new Set<Listener<McpRuntimeReloadEvent>>();

  return {
    isElectronDesktopMock: vi.fn(() => false),
    openExternalUrlMock: vi.fn(async () => undefined),
    reloadStartListeners: startSet,
    reloadDoneListeners: doneSet,
    stateChangedListeners: stateSet,
    mcpServiceMock: {
      checkOAuthStatus: { invoke: vi.fn() },
      loginMcpOAuth: { invoke: vi.fn() },
      logoutMcpOAuth: { invoke: vi.fn() },
      runtimeReloading: {
        on: vi.fn((cb: Listener<McpRuntimeReloadEvent>) => {
          startSet.add(cb);
          return () => startSet.delete(cb);
        }),
      },
      runtimeReloaded: {
        on: vi.fn((cb: Listener<McpRuntimeReloadEvent>) => {
          doneSet.add(cb);
          return () => doneSet.delete(cb);
        }),
      },
      stateChanged: {
        on: vi.fn((cb: Listener<McpRuntimeReloadEvent>) => {
          stateSet.add(cb);
          return () => stateSet.delete(cb);
        }),
      },
    },
  };
});

vi.mock('@/common/adapter/ipcBridge', () => ({
  mcpService: mcpServiceMock,
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: isElectronDesktopMock,
  openExternalUrl: openExternalUrlMock,
}));

import { useMcpOAuth } from '@/renderer/hooks/mcp/useMcpOAuth';

const httpServer: IMcpServer = {
  id: 'atlassian-rovo',
  name: 'Atlassian Rovo',
  enabled: true,
  transport: {
    type: 'streamable_http',
    url: 'https://mcp.atlassian.com/v1/mcp',
  },
  created_at: 1,
  updated_at: 1,
  original_json: '{}',
};

const stdioServer: IMcpServer = {
  id: 'local-stdio',
  name: 'Local Stdio',
  enabled: true,
  transport: {
    type: 'stdio',
    command: 'npx',
    args: [],
  },
  created_at: 1,
  updated_at: 1,
  original_json: '{}',
};

describe('useMcpOAuth web-first OAuth flow', () => {
  const originalOpen = window.open;

  beforeEach(() => {
    vi.clearAllMocks();
    reloadStartListeners.clear();
    reloadDoneListeners.clear();
    stateChangedListeners.clear();
    isElectronDesktopMock.mockReturnValue(false);
    window.open = vi.fn(() => ({ closed: false }) as Window);
  });

  afterEach(() => {
    window.open = originalOpen;
    vi.useRealTimers();
  });

  it('requests web mode, opens authorizeUrl in a new tab, and resolves once authenticated and not restarting', async () => {
    vi.useFakeTimers();
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=abc',
      state: 'abc',
      expiresAt: Date.now() + 60_000,
    });
    mcpServiceMock.checkOAuthStatus.invoke
      .mockResolvedValueOnce({ authenticated: false, restarting: false })
      .mockResolvedValueOnce({ authenticated: true, restarting: true })
      .mockResolvedValueOnce({ authenticated: true, restarting: false });

    const { result } = renderHook(() => useMcpOAuth());

    let loginPromise!: Promise<{ success: boolean; error?: string; cancelled?: boolean }>;
    act(() => {
      loginPromise = result.current.login(httpServer);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
      await vi.advanceTimersByTimeAsync(1_600);
      await vi.advanceTimersByTimeAsync(1_600);
    });

    const outcome = await loginPromise;

    expect(outcome).toMatchObject({ success: true, popupBlocked: false });
    expect(window.open).toHaveBeenCalledWith(
      'https://auth.atlassian.com/authorize?state=abc',
      '_blank',
      'noopener,noreferrer'
    );
    expect(result.current.oauthStatus[httpServer.id]?.isAuthenticated).toBe(true);
  });

  it('exposes popupBlocked and pendingAuthorizeUrl fallback when window.open is blocked', async () => {
    vi.useFakeTimers();
    window.open = vi.fn(() => null);
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=blocked',
      state: 'blocked',
      expiresAt: Date.now() + 60_000,
    });
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValueOnce({ authenticated: true });

    const { result } = renderHook(() => useMcpOAuth());

    let loginPromise!: Promise<{ success: boolean; popupBlocked?: boolean }>;
    act(() => {
      loginPromise = result.current.login(httpServer);
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.oauthStatus[httpServer.id]?.popupBlocked).toBe(true);
    expect(result.current.oauthStatus[httpServer.id]?.pendingAuthorizeUrl).toBe(
      'https://auth.atlassian.com/authorize?state=blocked'
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(await loginPromise).toMatchObject({ success: true, popupBlocked: true });
  });

  it('wakes up polling immediately when runtimeReloaded WebSocket event arrives', async () => {
    vi.useFakeTimers();
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=ws',
      expiresAt: Date.now() + 60_000,
    });
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValueOnce({
      authenticated: true,
      restarting: false,
    });

    const { result } = renderHook(() => useMcpOAuth());

    let loginPromise!: Promise<{ success: boolean }>;
    act(() => {
      loginPromise = result.current.login(httpServer);
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      for (const listener of reloadDoneListeners) {
        listener({ server_id: httpServer.id });
      }
      await Promise.resolve();
    });

    expect(await loginPromise).toMatchObject({ success: true });
  });

  it('resolves as cancelled when cancelLogin aborts a pending browser login', async () => {
    vi.useFakeTimers();
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=cancel',
      expiresAt: Date.now() + 60_000,
    });
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValue({ authenticated: false });

    const { result } = renderHook(() => useMcpOAuth());

    let loginPromise!: Promise<{ success: boolean; cancelled?: boolean }>;
    act(() => {
      loginPromise = result.current.login(httpServer);
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      result.current.cancelLogin(httpServer.id);
    });

    const outcome = await loginPromise;
    expect(outcome).toMatchObject({ success: false, cancelled: true });
    expect(result.current.loggingIn[httpServer.id]).toBe(false);
  });

  it('returns an error when OAuth authorization times out before authentication completes', async () => {
    vi.useFakeTimers();
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=expired',
      expiresAt: Date.now() + 1_000,
    });
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValue({ authenticated: false });

    const { result } = renderHook(() => useMcpOAuth({ pollIntervalMs: 5_000 }));

    let loginPromise!: Promise<{ success: boolean; error?: string }>;
    act(() => {
      loginPromise = result.current.login(httpServer);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    const outcome = await loginPromise;
    expect(outcome.success).toBe(false);
    expect(outcome.error).toContain('timed out');
  });

  it('supports legacy desktop response without authorizeUrl and rejects stdio transport immediately', async () => {
    isElectronDesktopMock.mockReturnValue(true);
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValue({ success: true });

    const { result } = renderHook(() => useMcpOAuth());

    const desktopOutcome = await act(async () => result.current.login(httpServer));
    const stdioOutcome = await act(async () => result.current.login(stdioServer));

    expect(desktopOutcome).toEqual({ success: true });
    expect(window.open).not.toHaveBeenCalled();
    expect(stdioOutcome.success).toBe(false);
  });

  it('opens authorizeUrl via openExternalUrl in Electron desktop mode and surfaces backend error responses', async () => {
    vi.useFakeTimers();
    isElectronDesktopMock.mockReturnValue(true);
    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValueOnce({
      success: true,
      authorizeUrl: 'https://auth.atlassian.com/authorize?state=desktop',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValueOnce({ authenticated: true, restarting: false });

    const { result } = renderHook(() => useMcpOAuth());

    let desktopPromise!: Promise<{ success: boolean }>;
    act(() => {
      desktopPromise = result.current.login(httpServer);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });

    expect(await desktopPromise).toMatchObject({ success: true });
    expect(openExternalUrlMock).toHaveBeenCalledWith('https://auth.atlassian.com/authorize?state=desktop');

    mcpServiceMock.loginMcpOAuth.invoke.mockResolvedValueOnce({ success: false, error: 'OAuth disabled' });
    const failedOutcome = await act(async () => result.current.login(httpServer));
    expect(failedOutcome).toEqual({ success: false, error: 'OAuth disabled' });
  });
});

describe('useMcpOAuth status checks, logout, and live reload state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reloadStartListeners.clear();
    reloadDoneListeners.clear();
    stateChangedListeners.clear();
  });

  it('updates authenticated, needsReauth, and reloading status from checkOAuthStatus and handles errors', async () => {
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValueOnce({
      authenticated: false,
      needsReauth: true,
      restarting: true,
    });

    const { result } = renderHook(() => useMcpOAuth());
    await act(async () => result.current.checkOAuthStatus(httpServer));

    expect(result.current.oauthStatus[httpServer.id]).toMatchObject({
      isChecking: false,
      isAuthenticated: false,
      needsReauth: true,
      isReloading: true,
    });

    mcpServiceMock.checkOAuthStatus.invoke.mockRejectedValueOnce(new Error('status failed'));
    await act(async () => result.current.checkOAuthStatus(httpServer));
    expect(result.current.oauthStatus[httpServer.id]?.error).toBe('status failed');
  });

  it('checks only HTTP/SSE servers in checkMultipleServers and supports manual login-required markers', async () => {
    mcpServiceMock.checkOAuthStatus.invoke.mockResolvedValueOnce({ authenticated: true });
    const { result } = renderHook(() => useMcpOAuth());

    await act(async () => result.current.checkMultipleServers([httpServer, stdioServer]));
    expect(mcpServiceMock.checkOAuthStatus.invoke).toHaveBeenCalledTimes(1);

    act(() => result.current.markLoginRequired(httpServer.id));
    expect(result.current.oauthStatus[httpServer.id]?.needsLogin).toBe(true);

    act(() => result.current.clearLoginRequired(httpServer.id));
    expect(result.current.oauthStatus[httpServer.id]?.isAuthenticated).toBe(true);
  });

  it('clears authentication state on logout, rejects stdio servers, and surfaces backend failures', async () => {
    mcpServiceMock.logoutMcpOAuth.invoke.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useMcpOAuth());

    const ok = await act(async () => result.current.logout(httpServer));
    expect(ok).toEqual({ success: true });
    expect(result.current.oauthStatus[httpServer.id]?.needsLogin).toBe(true);

    const stdioResult = await act(async () => result.current.logout(stdioServer));
    expect(stdioResult.success).toBe(false);

    mcpServiceMock.logoutMcpOAuth.invoke.mockRejectedValueOnce(new Error('network error'));
    const failed = await act(async () => result.current.logout(httpServer));
    expect(failed).toEqual({ success: false, error: 'network error' });
  });

  it('tracks runtimeReloading, broadcast runtimeReloaded, and stateChanged WebSocket events', () => {
    const { result } = renderHook(() => useMcpOAuth());

    act(() => {
      for (const listener of reloadStartListeners) {
        listener({ server_id: httpServer.id });
      }
    });
    expect(result.current.isRuntimeReloading).toBe(true);
    expect(result.current.oauthStatus[httpServer.id]?.isReloading).toBe(true);

    act(() => {
      for (const listener of reloadDoneListeners) {
        listener({});
      }
    });
    expect(result.current.isRuntimeReloading).toBe(false);
    expect(result.current.oauthStatus[httpServer.id]?.isReloading).toBe(false);

    act(() => {
      for (const listener of stateChangedListeners) {
        listener({ server_id: httpServer.id, status: 'needs_reauth' });
      }
    });
    expect(result.current.oauthStatus[httpServer.id]).toMatchObject({
      needsReauth: true,
      isAuthenticated: false,
    });

    act(() => {
      for (const listener of stateChangedListeners) {
        listener({ server_id: httpServer.id, status: 'connected' });
      }
    });
    expect(result.current.oauthStatus[httpServer.id]?.isAuthenticated).toBe(true);
  });
});
