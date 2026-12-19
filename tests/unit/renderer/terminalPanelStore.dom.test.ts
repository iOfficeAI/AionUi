/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  TERMINAL_PANEL_DEFAULT_HEIGHT,
  TERMINAL_PANEL_HEIGHT_STORAGE_KEY,
  TERMINAL_PANEL_MIN_HEIGHT,
  clampTerminalPanelHeightForViewport,
  getTerminalPanelState,
  resetTerminalPanelStateForTest,
  setTerminalPanelHeight,
  setTerminalPanelOpen,
  subscribeTerminalPanelState,
  toggleTerminalPanel,
} from '@renderer/pages/conversation/components/ChatLayout/TerminalPanel/terminalPanelStore';

describe('clampTerminalPanelHeightForViewport', () => {
  it('clamps to the minimum height and the viewport ceiling', () => {
    expect(clampTerminalPanelHeightForViewport(10, 800)).toBe(TERMINAL_PANEL_MIN_HEIGHT);
    expect(clampTerminalPanelHeightForViewport(5000, 800)).toBe(Math.round(800 * 0.72));
  });

  it('falls back safely for non-finite input', () => {
    expect(clampTerminalPanelHeightForViewport(Number.NaN, 800)).toBe(TERMINAL_PANEL_DEFAULT_HEIGHT);
    expect(clampTerminalPanelHeightForViewport(300, 0)).toBe(300);
  });
});

describe('terminal panel store', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTerminalPanelStateForTest();
  });

  it('toggles open state', () => {
    expect(getTerminalPanelState().open).toBe(false);
    toggleTerminalPanel();
    expect(getTerminalPanelState().open).toBe(true);
    setTerminalPanelOpen(false);
    expect(getTerminalPanelState().open).toBe(false);
  });

  it('clamps height changes and persists them to localStorage', () => {
    setTerminalPanelHeight(50);
    expect(getTerminalPanelState().height).toBe(TERMINAL_PANEL_MIN_HEIGHT);
    expect(localStorage.getItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY)).toBe(String(TERMINAL_PANEL_MIN_HEIGHT));

    setTerminalPanelHeight(400);
    expect(getTerminalPanelState().height).toBe(400);
    expect(localStorage.getItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY)).toBe('400');
  });

  it('does not persist transient drag updates when persist is false', () => {
    setTerminalPanelHeight(350);
    setTerminalPanelHeight(420, { persist: false });
    expect(getTerminalPanelState().height).toBe(420);
    expect(localStorage.getItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY)).toBe('350');
  });

  it('notifies subscribers on state changes and stops after unsubscribe', () => {
    const openStates: boolean[] = [];
    const unsubscribe = subscribeTerminalPanelState(() => openStates.push(getTerminalPanelState().open));
    toggleTerminalPanel();
    setTerminalPanelOpen(false);
    unsubscribe();
    toggleTerminalPanel();
    expect(openStates).toEqual([true, false]);
  });
});
