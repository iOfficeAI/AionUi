import { useState, useCallback, useEffect, useRef } from 'react';
import {
  mcpService,
  type McpOAuthLoginResponse,
  type McpOAuthStatusResponse,
  type McpRuntimeReloadEvent,
} from '@/common/adapter/ipcBridge';
import type { IMcpServer } from '@/common/config/storage';
import { isElectronDesktop, openExternalUrl } from '@/renderer/utils/platform';

export type McpOAuthStatus = {
  isAuthenticated: boolean;
  needsLogin: boolean;
  needsReauth?: boolean;
  isChecking: boolean;
  isReloading?: boolean;
  pendingAuthorizeUrl?: string;
  popupBlocked?: boolean;
  error?: string;
};

export type McpOAuthLoginResult = {
  success: boolean;
  cancelled?: boolean;
  popupBlocked?: boolean;
  authorizeUrl?: string;
  error?: string;
};

export type UseMcpOAuthOptions = {
  pollIntervalMs?: number;
  defaultTimeoutMs?: number;
};

const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_OAUTH_TIMEOUT_MS = 10 * 60 * 1000;
const MIN_OAUTH_TIMEOUT_MS = 15_000;
const MAX_OAUTH_TIMEOUT_MS = 15 * 60 * 1000;

const parseOAuthStatusFlags = (result: McpOAuthStatusResponse) => {
  const isAuthenticated = result.authenticated === true || result.connected === true;
  const needsReauth = result.needsReauth === true || result.needs_reauth === true || result.status === 'needs_reauth';
  const isReloading = result.restarting === true || result.status === 'reloading';
  return { isAuthenticated, needsReauth, isReloading };
};

const resolveAuthorizeUrl = (result: McpOAuthLoginResponse): string | undefined => {
  const url = result.authorizeUrl ?? result.authorize_url;
  return typeof url === 'string' && url.trim().length > 0 ? url.trim() : undefined;
};

const resolvePollTimeoutMs = (expiresAt: number | string | undefined, defaultTimeoutMs: number): number => {
  if (expiresAt === undefined || expiresAt === null) {
    return defaultTimeoutMs;
  }
  const parsedMs =
    typeof expiresAt === 'number' ? (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) : Date.parse(String(expiresAt));
  if (!Number.isFinite(parsedMs)) {
    return defaultTimeoutMs;
  }
  const remaining = parsedMs - Date.now();
  return Math.min(Math.max(remaining, MIN_OAUTH_TIMEOUT_MS), MAX_OAUTH_TIMEOUT_MS);
};

const getBrowserReturnOrigin = (): string | undefined => {
  if (isElectronDesktop() || typeof window === 'undefined') {
    return undefined;
  }
  const origin = window.location?.origin;
  if (typeof origin === 'string' && (origin.startsWith('http://') || origin.startsWith('https://'))) {
    return origin;
  }
  return undefined;
};

const openOAuthAuthorizeUrl = async (url: string): Promise<{ opened: boolean; popupBlocked: boolean }> => {
  if (isElectronDesktop()) {
    await openExternalUrl(url);
    return { opened: true, popupBlocked: false };
  }
  const popup = window.open(url, '_blank', 'noopener,noreferrer');
  return { opened: popup !== null, popupBlocked: popup === null };
};

type ActivePoll = {
  controller: AbortController;
  wake: () => void;
};

/**
 * MCP OAuth management hook.
 * Supports both web-first browser OAuth flows (authorizeUrl + polling + popup-blocked fallback)
 * and legacy desktop flows, plus live WebSocket runtime reload tracking.
 */
export const useMcpOAuth = (options: UseMcpOAuthOptions = {}) => {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS;

  const [oauthStatus, setOAuthStatus] = useState<Record<string, McpOAuthStatus>>({});
  const [loggingIn, setLoggingIn] = useState<Record<string, boolean>>({});
  const [loggingOut, setLoggingOut] = useState<Record<string, boolean>>({});
  const [isRuntimeReloading, setIsRuntimeReloading] = useState(false);

  const activePollsRef = useRef<Map<string, ActivePoll>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const poll of activePollsRef.current.values()) {
        poll.controller.abort();
      }
      activePollsRef.current.clear();
    };
  }, []);

  const getOAuthServerUrl = useCallback((server: IMcpServer): string | null => {
    if (
      server.transport.type === 'http' ||
      server.transport.type === 'sse' ||
      server.transport.type === 'streamable_http'
    ) {
      return server.transport.url;
    }
    return null;
  }, []);

  // Subscribe to backend WebSocket runtime reload and OAuth state events.
  useEffect(() => {
    const resolveEventServerId = (event?: McpRuntimeReloadEvent) => event?.serverId ?? event?.server_id;

    const unsubReloading = mcpService.runtimeReloading?.on?.((event) => {
      if (!mountedRef.current) return;
      setIsRuntimeReloading(true);
      const serverId = resolveEventServerId(event);
      if (serverId) {
        setOAuthStatus((prev) => ({
          ...prev,
          [serverId]: {
            isAuthenticated: prev[serverId]?.isAuthenticated ?? false,
            needsLogin: prev[serverId]?.needsLogin ?? false,
            needsReauth: prev[serverId]?.needsReauth ?? false,
            isChecking: prev[serverId]?.isChecking ?? false,
            pendingAuthorizeUrl: prev[serverId]?.pendingAuthorizeUrl,
            popupBlocked: prev[serverId]?.popupBlocked,
            isReloading: true,
          },
        }));
      }
    });

    const unsubReloaded = mcpService.runtimeReloaded?.on?.((event) => {
      if (!mountedRef.current) return;
      setIsRuntimeReloading(false);
      const serverId = resolveEventServerId(event);
      setOAuthStatus((prev) => {
        if (serverId) {
          const current = prev[serverId];
          if (!current) return prev;
          return {
            ...prev,
            [serverId]: {
              ...current,
              isReloading: false,
            },
          };
        }
        const next: Record<string, McpOAuthStatus> = {};
        for (const [id, status] of Object.entries(prev)) {
          next[id] = status.isReloading ? { ...status, isReloading: false } : status;
        }
        return next;
      });
      if (serverId) {
        activePollsRef.current.get(serverId)?.wake();
      } else {
        for (const poll of activePollsRef.current.values()) {
          poll.wake();
        }
      }
    });

    const unsubStateChanged = mcpService.stateChanged?.on?.((event) => {
      if (!mountedRef.current) return;
      const serverId = resolveEventServerId(event);
      if (!serverId) return;
      setOAuthStatus((prev) => {
        const current = prev[serverId];
        const status = event?.status;
        const isAuthenticated =
          status === 'connected'
            ? true
            : status === 'disconnected' || status === 'needs_reauth'
              ? false
              : (current?.isAuthenticated ?? false);
        const needsReauth = status === 'needs_reauth' ? true : status === 'connected' ? false : current?.needsReauth;
        const isReloading = event?.restarting === true || status === 'reloading';
        return {
          ...prev,
          [serverId]: {
            isAuthenticated,
            needsLogin: isAuthenticated ? false : (current?.needsLogin ?? false),
            needsReauth,
            isChecking: false,
            isReloading,
            pendingAuthorizeUrl: isAuthenticated ? undefined : current?.pendingAuthorizeUrl,
            popupBlocked: isAuthenticated ? false : current?.popupBlocked,
          },
        };
      });
      activePollsRef.current.get(serverId)?.wake();
    });

    return () => {
      unsubReloading?.();
      unsubReloaded?.();
      unsubStateChanged?.();
    };
  }, []);

  const checkOAuthStatus = useCallback(
    async (server: IMcpServer) => {
      const serverUrl = getOAuthServerUrl(server);
      if (!serverUrl) {
        return;
      }

      setOAuthStatus((prev) => ({
        ...prev,
        [server.id]: {
          ...prev[server.id],
          isAuthenticated: prev[server.id]?.isAuthenticated ?? false,
          needsLogin: prev[server.id]?.needsLogin ?? false,
          isChecking: true,
        },
      }));

      try {
        const result = await mcpService.checkOAuthStatus.invoke({
          server_url: serverUrl,
          serverId: server.id,
        });
        if (!mountedRef.current) return;
        const { isAuthenticated, needsReauth, isReloading } = parseOAuthStatusFlags(result);

        setOAuthStatus((prev) => ({
          ...prev,
          [server.id]: {
            ...prev[server.id],
            isAuthenticated,
            needsLogin: isAuthenticated ? false : (prev[server.id]?.needsLogin ?? false),
            needsReauth,
            isReloading,
            isChecking: false,
            error: undefined,
          },
        }));
      } catch (error) {
        console.error('Failed to check OAuth status:', error);
        if (!mountedRef.current) return;
        setOAuthStatus((prev) => ({
          ...prev,
          [server.id]: {
            ...prev[server.id],
            isAuthenticated: false,
            needsLogin: false,
            isChecking: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          },
        }));
      }
    },
    [getOAuthServerUrl]
  );

  const cancelLogin = useCallback((serverId: string) => {
    const active = activePollsRef.current.get(serverId);
    if (active) {
      active.controller.abort();
      activePollsRef.current.delete(serverId);
    }
    setLoggingIn((prev) => ({ ...prev, [serverId]: false }));
    setOAuthStatus((prev) => {
      const current = prev[serverId];
      if (!current) return prev;
      return {
        ...prev,
        [serverId]: {
          ...current,
          pendingAuthorizeUrl: undefined,
          popupBlocked: false,
        },
      };
    });
  }, []);

  const pollUntilAuthenticated = useCallback(
    async (
      server: IMcpServer,
      serverUrl: string,
      timeoutMs: number,
      controller: AbortController,
      registerWake: (wakeFn: () => void) => void
    ): Promise<McpOAuthLoginResult> => {
      const deadline = Date.now() + timeoutMs;

      const waitForNextTick = () =>
        new Promise<void>((resolve) => {
          if (controller.signal.aborted) {
            resolve();
            return;
          }
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', finish);
            resolve();
          };
          const timer = setTimeout(finish, pollIntervalMs);
          controller.signal.addEventListener('abort', finish, { once: true });
          registerWake(finish);
        });

      while (!controller.signal.aborted && Date.now() < deadline) {
        await waitForNextTick();
        if (controller.signal.aborted) {
          return { success: false, cancelled: true };
        }

        try {
          const status = await mcpService.checkOAuthStatus.invoke({
            server_url: serverUrl,
            serverId: server.id,
          });
          if (controller.signal.aborted || !mountedRef.current) {
            return { success: false, cancelled: true };
          }
          const { isAuthenticated, needsReauth, isReloading } = parseOAuthStatusFlags(status);
          if (isAuthenticated && !isReloading) {
            setOAuthStatus((prev) => ({
              ...prev,
              [server.id]: {
                isAuthenticated: true,
                needsLogin: false,
                needsReauth: false,
                isChecking: false,
                isReloading: false,
                pendingAuthorizeUrl: undefined,
                popupBlocked: false,
              },
            }));
            return { success: true };
          }

          if (isReloading || needsReauth) {
            setOAuthStatus((prev) => ({
              ...prev,
              [server.id]: {
                ...prev[server.id],
                isAuthenticated,
                needsLogin: isAuthenticated ? false : (prev[server.id]?.needsLogin ?? false),
                needsReauth,
                isReloading,
                isChecking: false,
              },
            }));
          }
        } catch {
          // Ignore transient polling failures while authorization or reload is in flight.
        }
      }

      if (controller.signal.aborted) {
        return { success: false, cancelled: true };
      }

      if (mountedRef.current) {
        setOAuthStatus((prev) => ({
          ...prev,
          [server.id]: {
            ...prev[server.id],
            pendingAuthorizeUrl: undefined,
            popupBlocked: false,
            error: 'OAuth authorization timed out',
          },
        }));
      }
      return { success: false, error: 'OAuth authorization timed out' };
    },
    [pollIntervalMs]
  );

  const login = useCallback(
    async (server: IMcpServer): Promise<McpOAuthLoginResult> => {
      const serverUrl = getOAuthServerUrl(server);
      if (!serverUrl) {
        return {
          success: false,
          error: 'OAuth is only supported for URL-based MCP transports',
        };
      }

      // Abort any previous in-flight OAuth poll for this server.
      const existingPoll = activePollsRef.current.get(server.id);
      if (existingPoll) {
        existingPoll.controller.abort();
        activePollsRef.current.delete(server.id);
      }

      setLoggingIn((prev) => ({ ...prev, [server.id]: true }));

      try {
        const returnOrigin = getBrowserReturnOrigin();
        const result = await mcpService.loginMcpOAuth.invoke({
          server_url: serverUrl,
          serverId: server.id,
          mode: isElectronDesktop() ? 'desktop' : 'web',
          ...(returnOrigin ? { returnOrigin } : {}),
        });

        const authorizeUrl = resolveAuthorizeUrl(result);
        if (authorizeUrl) {
          const { popupBlocked } = await openOAuthAuthorizeUrl(authorizeUrl);
          if (!mountedRef.current) {
            return { success: false, cancelled: true };
          }

          setOAuthStatus((prev) => ({
            ...prev,
            [server.id]: {
              ...prev[server.id],
              isAuthenticated: prev[server.id]?.isAuthenticated ?? false,
              needsLogin: prev[server.id]?.needsLogin ?? true,
              needsReauth: prev[server.id]?.needsReauth ?? false,
              isChecking: false,
              pendingAuthorizeUrl: authorizeUrl,
              popupBlocked,
              error: undefined,
            },
          }));

          const controller = new AbortController();
          let wakeFn: (() => void) | undefined;
          const pollEntry: ActivePoll = {
            controller,
            wake: () => wakeFn?.(),
          };
          activePollsRef.current.set(server.id, pollEntry);

          const timeoutMs = resolvePollTimeoutMs(result.expiresAt ?? result.expires_at, defaultTimeoutMs);
          try {
            const pollResult = await pollUntilAuthenticated(server, serverUrl, timeoutMs, controller, (fn) => {
              wakeFn = fn;
            });
            return { ...pollResult, authorizeUrl, popupBlocked };
          } finally {
            if (activePollsRef.current.get(server.id) === pollEntry) {
              activePollsRef.current.delete(server.id);
            }
          }
        }

        if (result.success) {
          if (mountedRef.current) {
            setOAuthStatus((prev) => ({
              ...prev,
              [server.id]: {
                isAuthenticated: true,
                needsLogin: false,
                needsReauth: false,
                isChecking: false,
                isReloading: false,
                pendingAuthorizeUrl: undefined,
                popupBlocked: false,
              },
            }));
          }
          return { success: true };
        }

        return {
          success: false,
          error: result.error || 'Login failed',
        };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      } finally {
        if (mountedRef.current) {
          setLoggingIn((prev) => ({ ...prev, [server.id]: false }));
        }
      }
    },
    [defaultTimeoutMs, getOAuthServerUrl, pollUntilAuthenticated]
  );

  const logout = useCallback(
    async (server: IMcpServer): Promise<{ success: boolean; error?: string }> => {
      const serverUrl = getOAuthServerUrl(server);
      if (!serverUrl) {
        return {
          success: false,
          error: 'OAuth is only supported for URL-based MCP transports',
        };
      }

      cancelLogin(server.id);
      setLoggingOut((prev) => ({ ...prev, [server.id]: true }));

      try {
        await mcpService.logoutMcpOAuth.invoke({
          server_url: serverUrl,
          serverId: server.id,
        });

        if (mountedRef.current) {
          setOAuthStatus((prev) => ({
            ...prev,
            [server.id]: {
              isAuthenticated: false,
              needsLogin: true,
              needsReauth: false,
              isChecking: false,
              isReloading: false,
              pendingAuthorizeUrl: undefined,
              popupBlocked: false,
            },
          }));
        }
        return { success: true };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
        };
      } finally {
        if (mountedRef.current) {
          setLoggingOut((prev) => ({ ...prev, [server.id]: false }));
        }
      }
    },
    [cancelLogin, getOAuthServerUrl]
  );

  const checkMultipleServers = useCallback(
    async (servers: IMcpServer[]) => {
      const httpServers = servers.filter((s) => getOAuthServerUrl(s));
      await Promise.all(httpServers.map((server) => checkOAuthStatus(server)));
    },
    [checkOAuthStatus, getOAuthServerUrl]
  );

  return {
    oauthStatus,
    loggingIn,
    loggingOut,
    isRuntimeReloading,
    checkOAuthStatus,
    checkMultipleServers,
    cancelLogin,
    markLoginRequired: useCallback((serverId: string) => {
      setOAuthStatus((prev) => ({
        ...prev,
        [serverId]: {
          ...prev[serverId],
          isAuthenticated: prev[serverId]?.isAuthenticated ?? false,
          needsLogin: true,
          isChecking: false,
        },
      }));
    }, []),
    clearLoginRequired: useCallback((serverId: string) => {
      setOAuthStatus((prev) => ({
        ...prev,
        [serverId]: {
          ...prev[serverId],
          isAuthenticated: prev[serverId]?.isAuthenticated ?? false,
          needsLogin: false,
          needsReauth: false,
          isChecking: false,
        },
      }));
    }, []),
    login,
    logout,
  };
};
