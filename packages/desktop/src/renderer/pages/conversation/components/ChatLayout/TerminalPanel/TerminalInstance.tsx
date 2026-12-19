/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { openExternalUrl } from '@/renderer/utils/platform';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  connectTerminalStream,
  resizeTerminalSession,
  sendTerminalInput,
  type TerminalSessionInfo,
} from './terminalClient';
import { TERMINAL_FONT_FAMILY, TERMINAL_THEME } from './terminalTheme';

type TerminalInstanceProps = {
  session: TerminalSessionInfo;
  active: boolean;
  onExit: (exitCode: number | null, signal: number | null) => void;
};

const isMacPlatform = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
};

const TerminalInstance: React.FC<TerminalInstanceProps> = ({ session, active, onExit }) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sessionRef = useRef(session);
  const onExitRef = useRef(onExit);
  const tRef = useRef(t);
  const inputChainRef = useRef<Promise<void>>(Promise.resolve());
  sessionRef.current = session;
  onExitRef.current = onExit;
  tRef.current = t;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const term = new Terminal({
      theme: TERMINAL_THEME,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 6000,
      allowTransparency: false,
      macOptionIsMeta: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        event.preventDefault();
        void openExternalUrl(uri);
      })
    );
    term.open(container);
    terminalRef.current = term;

    const fitNow = (): void => {
      if (container.clientWidth < 8 || container.clientHeight < 8) return;
      try {
        fitAddon.fit();
      } catch {
        // Container not measurable yet.
      }
    };

    const rafId = requestAnimationFrame(fitNow);

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleResize = (cols: number, rows: number): void => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        void resizeTerminalSession(sessionRef.current, cols, rows).catch((): void => undefined);
      }, 120);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((): void => {
            requestAnimationFrame(fitNow);
          })
        : null;
    resizeObserver?.observe(container);

    const onWindowResize = (): void => {
      requestAnimationFrame(fitNow);
    };
    window.addEventListener('resize', onWindowResize);

    const dataDisposable = term.onData((data: string): void => {
      const currentSession = sessionRef.current;
      if (currentSession.status !== 'running') return;
      // Serialize writes so fast typing/paste never reorders across HTTP requests.
      inputChainRef.current = inputChainRef.current
        .then((): Promise<void> => sendTerminalInput(currentSession, data))
        .catch((): void => undefined);
    });
    const resizeDisposable = term.onResize(({ cols, rows }): void => {
      scheduleResize(cols, rows);
    });

    const mac = isMacPlatform();
    term.attachCustomKeyEventHandler((event): boolean => {
      if (event.type !== 'keydown') return true;
      const key = event.key.toLowerCase();
      const isCopy = mac ? event.metaKey && key === 'c' : event.ctrlKey && event.shiftKey && key === 'c';
      if (isCopy && term.hasSelection()) {
        event.preventDefault();
        void navigator.clipboard?.writeText(term.getSelection()).catch((): void => undefined);
        return false;
      }
      const isPaste = mac ? event.metaKey && key === 'v' : event.ctrlKey && event.shiftKey && key === 'v';
      if (isPaste && navigator.clipboard?.readText) {
        event.preventDefault();
        void navigator.clipboard
          .readText()
          .then((text: string): void => {
            if (text) term.paste(text);
          })
          .catch((): void => undefined);
        return false;
      }
      return true;
    });

    const disposeStream = connectTerminalStream(sessionRef.current, {
      onSnapshot: (snapshotSession, output) => {
        term.reset();
        if (output) term.write(output);
        if (snapshotSession.status === 'exited') {
          onExitRef.current(snapshotSession.exitCode, snapshotSession.signal);
        }
        requestAnimationFrame(fitNow);
      },
      onData: (chunk) => {
        term.write(chunk);
      },
      onExit: (exitCode, signal) => {
        const notice =
          typeof signal === 'number'
            ? tRef.current('conversation.terminal.processTerminated', {
                signal,
                defaultValue: `Process terminated: ${signal}`,
              })
            : typeof exitCode === 'number'
              ? tRef.current('conversation.terminal.processExited', {
                  code: exitCode,
                  defaultValue: `Process exited: ${exitCode}`,
                })
              : tRef.current('conversation.terminal.terminalClosed', { defaultValue: 'Process exited' });
        term.writeln(`\r\n\x1b[2m[${notice}]\x1b[0m`);
        onExitRef.current(exitCode, signal);
      },
      onRemoved: () => {
        term.writeln(
          `\r\n\x1b[2m[${tRef.current('conversation.terminal.terminalClosed', { defaultValue: 'Terminal closed' })}]\x1b[0m`
        );
      },
    });

    return () => {
      disposeStream();
      cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onWindowResize);
      dataDisposable.dispose();
      resizeDisposable.dispose();
      term.dispose();
      terminalRef.current = null;
    };
    // Reconnect only when the session identity changes; status updates keep the live xterm.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  useEffect(() => {
    if (active) {
      requestAnimationFrame(() => terminalRef.current?.focus());
    }
  }, [active]);

  return <div ref={containerRef} className='terminal-dock__surface' data-testid='terminal-instance' />;
};

export default TerminalInstance;
