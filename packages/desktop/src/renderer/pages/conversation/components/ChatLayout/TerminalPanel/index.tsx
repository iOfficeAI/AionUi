/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isWindows } from '@/renderer/utils/platform';
import { Button, Message, Tooltip } from '@arco-design/web-react';
import { Close, Down, Plus, Robot, Terminal } from '@icon-park/react';
import classNames from 'classnames';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AgentActivityView from './AgentActivityView';
import TerminalInstance from './TerminalInstance';
import {
  TerminalClientError,
  createTerminalSession,
  listTerminalSessions,
  removeTerminalSession,
  type TerminalSessionInfo,
} from './terminalClient';
import {
  getTerminalPanelState,
  setTerminalPanelHeight,
  setTerminalPanelOpen,
  useTerminalContext,
  useTerminalPanelState,
} from './terminalPanelStore';
import './terminal.css';

type PanelView = 'terminal' | 'agent';

const preferredSessionByScope = new Map<string, string>();

const normalizePathForCompare = (value: string): string => {
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return isWindows() ? normalized.toLowerCase() : normalized;
};

const getScopeKey = (workspacePath?: string): string => {
  const trimmed = workspacePath?.trim();
  return trimmed ? normalizePathForCompare(trimmed) : '__default__';
};

const filterSessionsForScope = (sessions: TerminalSessionInfo[], workspacePath?: string): TerminalSessionInfo[] => {
  const trimmed = workspacePath?.trim();
  if (!trimmed) return sessions;
  const target = normalizePathForCompare(trimmed);
  return sessions.filter((session) => normalizePathForCompare(session.cwd) === target);
};

const getSessionBaseTitle = (session: TerminalSessionInfo): string => {
  if (session.title?.trim()) return session.title.trim();
  const normalized = session.cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized.split('/').filter(Boolean).pop() || session.shell || 'terminal';
};

const getSessionLabel = (session: TerminalSessionInfo, sessions: TerminalSessionInfo[]): string => {
  const base = getSessionBaseTitle(session);
  const sameTitle = sessions.filter((item) => getSessionBaseTitle(item) === base);
  if (sameTitle.length <= 1) return base;
  const index = sameTitle.findIndex((item) => item.id === session.id) + 1;
  return `${base} ${index}`;
};

const resolveTerminalErrorKey = (error: unknown, fallbackKey: string): string => {
  if (error instanceof TerminalClientError) {
    switch (error.code) {
      case 'TERMINAL_UNAVAILABLE':
        return 'conversation.terminal.unavailable';
      case 'TERMINAL_UNAUTHORIZED':
        return 'conversation.terminal.sessionExpired';
      case 'INVALID_CWD':
        return 'conversation.terminal.invalidFolder';
      case 'TOO_MANY_SESSIONS':
        return 'conversation.terminal.tooManySessions';
      case 'TERMINAL_NETWORK':
        return 'conversation.terminal.connectionFailed';
      default:
        return fallbackKey;
    }
  }
  return fallbackKey;
};

const TerminalPanel: React.FC = () => {
  const { t } = useTranslation();
  const { workspacePath, conversationId } = useTerminalContext();
  const { open, height } = useTerminalPanelState();
  const [visible, setVisible] = useState(open);
  // Start collapsed so a lazily-mounted panel still slides up on first open.
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [view, setView] = useState<PanelView>('terminal');
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [agentCount, setAgentCount] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const creatingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRafRef = useRef<number | null>(null);
  const previousScopeRef = useRef(getScopeKey(workspacePath));
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const scopeKey = getScopeKey(workspacePath);
  const normalizedWorkspacePath = workspacePath?.trim() || undefined;

  // Slide-up / slide-down animation lifecycle.
  useEffect(() => {
    if (open) {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setVisible(true);
      openRafRef.current = requestAnimationFrame(() => {
        openRafRef.current = requestAnimationFrame(() => {
          openRafRef.current = null;
          setExpanded(true);
        });
      });
    } else {
      setExpanded(false);
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setVisible(false);
      }, 260);
    }
    return () => {
      if (openRafRef.current !== null) {
        cancelAnimationFrame(openRafRef.current);
        openRafRef.current = null;
      }
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Load terminals for the active workspace folder; auto-open the first one.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;

    if (previousScopeRef.current !== scopeKey) {
      previousScopeRef.current = scopeKey;
      setSessions([]);
      setActiveSessionId(null);
      setErrorKey(null);
      setView('terminal');
    }

    const load = async () => {
      setLoading(true);
      setErrorKey(null);
      try {
        const all = await listTerminalSessions();
        if (cancelled) return;
        const scoped = filterSessionsForScope(all, normalizedWorkspacePath);
        setSessions(scoped);

        let nextActive: string | null = null;
        const preferred = preferredSessionByScope.get(scopeKey);
        if (preferred && scoped.some((session) => session.id === preferred)) {
          nextActive = preferred;
        } else if (scoped.length > 0) {
          nextActive = (scoped.find((session) => session.status === 'running') ?? scoped[0]).id;
        }
        setActiveSessionId(nextActive);

        if (scoped.length === 0 && !creatingRef.current) {
          creatingRef.current = true;
          try {
            const created = await createTerminalSession({
              cwd: normalizedWorkspacePath,
              cols: 100,
              rows: 28,
            });
            if (cancelled) return;
            setSessions([created]);
            setActiveSessionId(created.id);
            preferredSessionByScope.set(scopeKey, created.id);
            setView('terminal');
          } catch (error) {
            if (!cancelled) setErrorKey(resolveTerminalErrorKey(error, 'conversation.terminal.createFailed'));
          } finally {
            creatingRef.current = false;
          }
        }
      } catch (error) {
        if (!cancelled) setErrorKey(resolveTerminalErrorKey(error, 'conversation.terminal.loadFailed'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, scopeKey, normalizedWorkspacePath, reloadNonce]);

  // Cross-client / background sync: refresh the folder's terminals every few
  // seconds while the dock is open so a terminal started from another
  // device (LAN WebUI) or a process that exited in a hidden tab stays in sync.
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const sync = async () => {
      try {
        const all = await listTerminalSessions();
        if (cancelled) return;
        const scoped = filterSessionsForScope(all, normalizedWorkspacePath);
        setSessions((previous) => {
          const same =
            previous.length === scoped.length &&
            previous.every(
              (session, index) =>
                session.id === scoped[index].id &&
                session.status === scoped[index].status &&
                session.exitCode === scoped[index].exitCode
            );
          return same ? previous : scoped;
        });
        setActiveSessionId((current) =>
          current && scoped.some((session) => session.id === current) ? current : (scoped[0]?.id ?? null)
        );
      } catch {
        // Keep the current tabs; SSE streams surface connection problems.
      }
    };
    const timer = setInterval(() => {
      void sync();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, scopeKey, normalizedWorkspacePath]);

  const handleCreateSession = useCallback(async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setErrorKey(null);
    try {
      const created = await createTerminalSession({
        cwd: normalizedWorkspacePath,
        cols: 100,
        rows: 28,
      });
      setSessions((previous) => [...previous, created]);
      setActiveSessionId(created.id);
      preferredSessionByScope.set(scopeKey, created.id);
      setView('terminal');
    } catch (error) {
      const key = resolveTerminalErrorKey(error, 'conversation.terminal.createFailed');
      Message.error(t(key));
    } finally {
      creatingRef.current = false;
    }
  }, [normalizedWorkspacePath, scopeKey, t]);

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      setActiveSessionId(sessionId);
      preferredSessionByScope.set(scopeKey, sessionId);
      setView('terminal');
    },
    [scopeKey]
  );

  const handleCloseSession = useCallback(
    async (session: TerminalSessionInfo) => {
      try {
        await removeTerminalSession(session);
      } catch (error) {
        if (!(error instanceof TerminalClientError && error.code === 'SESSION_NOT_FOUND')) {
          Message.error(t(resolveTerminalErrorKey(error, 'conversation.terminal.connectionFailed')));
          return;
        }
      }
      setSessions((previous) => previous.filter((item) => item.id !== session.id));
      setActiveSessionId((current) => {
        if (current !== session.id) return current;
        const remaining = sessions.filter((item) => item.id !== session.id);
        const next = remaining[remaining.length - 1]?.id ?? null;
        if (next) preferredSessionByScope.set(scopeKey, next);
        return next;
      });
    },
    [scopeKey, sessions, t]
  );

  const handleSessionExit = useCallback((sessionId: string, exitCode: number | null, signal: number | null) => {
    setSessions((previous) =>
      previous.map((session) =>
        session.id === sessionId ? { ...session, status: 'exited', exitCode, signal } : session
      )
    );
  }, []);

  const handleResizePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { startY: event.clientY, startHeight: getTerminalPanelState().height };
    setDragging(true);
  }, []);

  const handleResizePointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const nextHeight = drag.startHeight + (drag.startY - event.clientY);
    setTerminalPanelHeight(nextHeight, { persist: false });
  }, []);

  const finishResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setTerminalPanelHeight(getTerminalPanelState().height, { persist: true });
  }, []);

  const handleResizeKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setTerminalPanelHeight(getTerminalPanelState().height + 24);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setTerminalPanelHeight(getTerminalPanelState().height - 24);
    }
  }, []);

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? null,
    [activeSessionId, sessions]
  );

  if (!visible) return null;

  const showTerminalEmpty = !activeSession && !loading && !errorKey;

  return (
    <section
      className={classNames('terminal-dock', {
        'terminal-dock--expanded': expanded,
        'terminal-dock--dragging': dragging,
      })}
      style={{ height: expanded ? height : 0 }}
      data-testid='terminal-dock'
      aria-hidden={!open}
    >
      <div
        className='terminal-dock__handle'
        role='separator'
        aria-orientation='horizontal'
        aria-label={t('conversation.terminal.resize')}
        tabIndex={0}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onKeyDown={handleResizeKeyDown}
        onDoubleClick={() => setTerminalPanelHeight(320)}
      />
      <div className='terminal-dock__inner' style={{ height }}>
        <div className='terminal-dock__header'>
          <div className='terminal-dock__tabs' role='tablist' aria-label={t('conversation.terminal.title')}>
            {sessions.map((session) => {
              const isActive = view === 'terminal' && activeSessionId === session.id;
              const label = getSessionLabel(session, sessions);
              const dotClass =
                session.status === 'running'
                  ? 'terminal-dock__status-dot terminal-dock__status-dot--running'
                  : session.exitCode === 0
                    ? 'terminal-dock__status-dot terminal-dock__status-dot--ok'
                    : 'terminal-dock__status-dot terminal-dock__status-dot--error';
              return (
                <div
                  key={session.id}
                  role='tab'
                  aria-selected={isActive}
                  tabIndex={0}
                  className={classNames('terminal-dock__tab', isActive && 'terminal-dock__tab--active')}
                  onClick={() => handleSelectSession(session.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleSelectSession(session.id);
                    }
                  }}
                  title={`${label} — ${session.cwd}`}
                  data-testid={`terminal-tab-${session.id}`}
                >
                  <span className={dotClass} aria-hidden='true' />
                  <span className='terminal-dock__tab-label'>{label}</span>
                  <Button
                    type='text'
                    size='mini'
                    shape='circle'
                    className='terminal-dock__tab-close'
                    aria-label={t('conversation.terminal.closeSession')}
                    icon={<Close size={12} />}
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleCloseSession(session);
                    }}
                  />
                </div>
              );
            })}
            <Tooltip content={t('conversation.terminal.newTerminalTooltip')} mini>
              <Button
                type='text'
                size='mini'
                shape='circle'
                className='terminal-dock__icon-btn'
                aria-label={t('conversation.terminal.newTerminal')}
                icon={<Plus size={14} />}
                onClick={() => void handleCreateSession()}
                data-testid='terminal-new-session'
              />
            </Tooltip>
          </div>
          <div className='terminal-dock__actions'>
            {conversationId && (
              <Tooltip content={t('conversation.terminal.agentActivity')} mini>
                <Button
                  type='text'
                  size='mini'
                  className={classNames(
                    'terminal-dock__action-btn',
                    view === 'agent' && 'terminal-dock__action-btn--active'
                  )}
                  onClick={() => setView((current) => (current === 'agent' ? 'terminal' : 'agent'))}
                  data-testid='terminal-agent-tab'
                >
                  <Robot size={14} />
                  <span className='terminal-dock__action-label'>{t('conversation.terminal.agentActivity')}</span>
                  {agentCount > 0 && <span className='terminal-dock__count'>{agentCount}</span>}
                </Button>
              </Tooltip>
            )}
            <Tooltip content={t('conversation.terminal.close')} mini>
              <Button
                type='text'
                size='mini'
                shape='circle'
                className='terminal-dock__icon-btn'
                aria-label={t('conversation.terminal.close')}
                icon={<Down size={14} />}
                onClick={() => setTerminalPanelOpen(false)}
              />
            </Tooltip>
          </div>
        </div>
        <div className='terminal-dock__body'>
          <div className={classNames('terminal-dock__pane', view !== 'terminal' && 'terminal-dock__pane--hidden')}>
            {activeSession ? (
              <TerminalInstance
                key={activeSession.id}
                session={activeSession}
                active={view === 'terminal'}
                onExit={(exitCode, signal) => handleSessionExit(activeSession.id, exitCode, signal)}
              />
            ) : errorKey ? (
              <div className='terminal-dock__empty' data-testid='terminal-error'>
                <Terminal size={22} />
                <span>{t(errorKey)}</span>
                <Button size='small' type='outline' onClick={() => setReloadNonce((value) => value + 1)}>
                  {t('conversation.terminal.retry')}
                </Button>
              </div>
            ) : loading ? (
              <div className='terminal-dock__empty' data-testid='terminal-loading'>
                <span className='terminal-dock__spinner' aria-hidden='true' />
                <span>{t('conversation.terminal.starting')}</span>
              </div>
            ) : showTerminalEmpty ? (
              <div className='terminal-dock__empty' data-testid='terminal-empty'>
                <Terminal size={22} />
                <span>{t('conversation.terminal.noTerminals')}</span>
                <Button size='small' type='primary' onClick={() => void handleCreateSession()}>
                  {t('conversation.terminal.newTerminal')}
                </Button>
              </div>
            ) : null}
          </div>
          {conversationId && (
            <div className={classNames('terminal-dock__pane', view !== 'agent' && 'terminal-dock__pane--hidden')}>
              <AgentActivityView conversationId={conversationId} onCountChange={setAgentCount} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default TerminalPanel;
