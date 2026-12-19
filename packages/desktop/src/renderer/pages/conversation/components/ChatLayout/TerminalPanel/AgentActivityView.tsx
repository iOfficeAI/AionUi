/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { loadLatestConversationMessages } from '@/renderer/utils/chat/messagePagination';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Robot } from '@icon-park/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  applyAgentStreamFrame,
  extractAgentCommandsFromMessages,
  mergeAgentCommandEntries,
  type AgentCommandEntry,
  type AgentCommandStatus,
} from './agentActivity';
import { TERMINAL_ANSI, TERMINAL_FONT_FAMILY, TERMINAL_THEME } from './terminalTheme';

type AgentActivityViewProps = {
  conversationId?: string;
  onCountChange?: (count: number) => void;
};

const MAX_RENDERED_ENTRIES = 60;
const MAX_OUTPUT_CHARS = 16_000;

const statusLabel = (entry: AgentCommandEntry, t: (key: string, options?: Record<string, unknown>) => string) => {
  if (entry.status === 'running') return t('conversation.terminal.running', { defaultValue: 'Running' });
  if (entry.status === 'pending') return t('conversation.terminal.pending', { defaultValue: 'Pending' });
  if (entry.status === 'canceled') return t('conversation.terminal.stopped', { defaultValue: 'Stopped' });
  if (typeof entry.exitCode === 'number') {
    return t('conversation.terminal.exited', { code: entry.exitCode, defaultValue: 'Exit {{code}}' });
  }
  return entry.status === 'completed'
    ? t('conversation.terminal.agentActivityDone', { defaultValue: 'Done' })
    : t('conversation.terminal.agentActivityFailed', { defaultValue: 'Failed' });
};

const statusColor = (status: AgentCommandStatus): string => {
  switch (status) {
    case 'completed':
      return TERMINAL_ANSI.green;
    case 'failed':
      return TERMINAL_ANSI.red;
    case 'canceled':
      return TERMINAL_ANSI.yellow;
    default:
      return TERMINAL_ANSI.cyan;
  }
};

const truncateOutput = (output: string): string => {
  const normalized = output.replace(/\r\n/g, '\n');
  if (normalized.length <= MAX_OUTPUT_CHARS) return normalized;
  return `…${normalized.slice(-MAX_OUTPUT_CHARS)}`;
};

const buildAgentLog = (
  entries: AgentCommandEntry[],
  t: (key: string, options?: Record<string, unknown>) => string
): string => {
  const visible = entries.slice(-MAX_RENDERED_ENTRIES);
  const blocks = visible.map((entry) => {
    const header = `${TERMINAL_ANSI.bold}${TERMINAL_ANSI.yellow}$ ${entry.command}${TERMINAL_ANSI.reset}  ${statusColor(entry.status)}${statusLabel(entry, t)}${TERMINAL_ANSI.reset}`;
    const output = truncateOutput(entry.output ?? '').replace(/\r/g, '');
    if (!output.trim()) return header;
    const suffix = output.endsWith('\n') ? output : `${output}\n`;
    return `${header}\n${suffix}`;
  });
  return `${blocks.join('\n')}\n`;
};

const AgentActivityView: React.FC<AgentActivityViewProps> = ({ conversationId, onCountChange }) => {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<AgentCommandEntry[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const rafRef = useRef<number | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;

  useEffect(() => {
    if (!conversationId) {
      setEntries([]);
      return undefined;
    }

    let cancelled = false;
    setEntries([]);

    void loadLatestConversationMessages(conversationId, { limit: 200, contentMode: 'full' })
      .then((page) => {
        if (cancelled) return;
        const initial = extractAgentCommandsFromMessages(page.items);
        setEntries((previous) => mergeAgentCommandEntries(initial, previous));
      })
      .catch(() => {
        // History is best-effort; live frames still populate the view.
      });

    const dispose = ipcBridge.conversation.responseStream.on((frame) => {
      if (frame.conversation_id !== conversationId) return;
      setEntries((previous) => applyAgentStreamFrame(previous, frame));
    });

    return () => {
      cancelled = true;
      dispose();
    };
  }, [conversationId]);

  useEffect(() => {
    onCountChangeRef.current?.(entries.length);
  }, [entries.length]);

  const logText = useMemo(() => (entries.length > 0 ? buildAgentLog(entries, t) : ''), [entries, t]);

  // Create the read-only xterm once for the agent terminal view.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const term = new Terminal({
      theme: TERMINAL_THEME,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: 12.5,
      lineHeight: 1.25,
      disableStdin: true,
      cursorBlink: false,
      scrollback: 7000,
      convertEol: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;
    fitRef.current = fitAddon;

    const fitNow = (): void => {
      if (container.clientWidth < 8 || container.clientHeight < 8) return;
      try {
        fitAddon.fit();
      } catch {
        // Not measurable yet.
      }
    };
    const rafId = requestAnimationFrame(fitNow);
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((): void => {
            requestAnimationFrame(fitNow);
          })
        : null;
    observer?.observe(container);
    const onWindowResize = (): void => {
      requestAnimationFrame(fitNow);
    };
    window.addEventListener('resize', onWindowResize);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', onWindowResize);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return undefined;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      term.reset();
      if (logText) {
        term.write(logText);
        term.scrollToBottom();
      }
    });
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [logText]);

  const isEmpty = entries.length === 0;

  return (
    <div className='terminal-dock__agent' data-testid='terminal-agent-activity'>
      <div ref={containerRef} className='terminal-dock__surface' />
      {isEmpty && (
        <div className='terminal-dock__empty terminal-dock__empty--overlay'>
          <Robot theme='outline' size={22} />
          <span>{t('conversation.terminal.agentActivityEmpty')}</span>
        </div>
      )}
    </div>
  );
};

export default AgentActivityView;
