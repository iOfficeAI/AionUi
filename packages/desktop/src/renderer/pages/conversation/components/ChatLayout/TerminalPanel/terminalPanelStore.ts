/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

export const TERMINAL_PANEL_HEIGHT_STORAGE_KEY = 'aionui.terminal-panel.height';
export const TERMINAL_PANEL_MIN_HEIGHT = 160;
export const TERMINAL_PANEL_DEFAULT_HEIGHT = 320;
const TERMINAL_PANEL_MAX_VIEWPORT_RATIO = 0.72;

export type TerminalPanelState = {
  open: boolean;
  height: number;
};

export const clampTerminalPanelHeightForViewport = (height: number, viewportHeight: number): number => {
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const max = Math.max(TERMINAL_PANEL_MIN_HEIGHT, Math.round(safeViewport * TERMINAL_PANEL_MAX_VIEWPORT_RATIO));
  const numeric = Number.isFinite(height) ? Math.round(height) : TERMINAL_PANEL_DEFAULT_HEIGHT;
  return Math.min(max, Math.max(TERMINAL_PANEL_MIN_HEIGHT, numeric));
};

export const clampTerminalPanelHeight = (height: number): number =>
  clampTerminalPanelHeightForViewport(height, typeof window !== 'undefined' ? window.innerHeight : 800);

const readInitialHeight = (): number => {
  if (typeof window === 'undefined') return TERMINAL_PANEL_DEFAULT_HEIGHT;
  try {
    const raw = Number(window.localStorage.getItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(raw) && raw > 0) {
      return clampTerminalPanelHeight(raw);
    }
  } catch {
    // Storage unavailable.
  }
  return TERMINAL_PANEL_DEFAULT_HEIGHT;
};

let state: TerminalPanelState = { open: false, height: readInitialHeight() };
const listeners = new Set<() => void>();

const emit = (): void => {
  for (const listener of Array.from(listeners)) listener();
};

export const getTerminalPanelState = (): TerminalPanelState => state;

export const subscribeTerminalPanelState = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const setTerminalPanelOpen = (open: boolean): void => {
  if (state.open === open) return;
  state = { ...state, open };
  emit();
};

export const toggleTerminalPanel = (): void => {
  setTerminalPanelOpen(!state.open);
};

export const setTerminalPanelHeight = (height: number, options: { persist?: boolean } = {}): void => {
  const clamped = clampTerminalPanelHeight(height);
  if (state.height === clamped) {
    if (options.persist !== false) {
      try {
        window.localStorage.setItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY, String(clamped));
      } catch {
        // Storage unavailable.
      }
    }
    return;
  }
  state = { ...state, height: clamped };
  if (options.persist !== false && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TERMINAL_PANEL_HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      // Storage unavailable.
    }
  }
  emit();
};

export const resetTerminalPanelHeight = (): void => {
  setTerminalPanelHeight(TERMINAL_PANEL_DEFAULT_HEIGHT);
};

export const useTerminalPanelState = (): TerminalPanelState =>
  useSyncExternalStore(subscribeTerminalPanelState, getTerminalPanelState, getTerminalPanelState);

export type TerminalContext = {
  workspacePath?: string;
  conversationId?: string;
};

let contextState: TerminalContext = {};
const contextListeners = new Set<() => void>();

export const getTerminalContext = (): TerminalContext => contextState;

export const subscribeTerminalContext = (listener: () => void): (() => void) => {
  contextListeners.add(listener);
  return () => {
    contextListeners.delete(listener);
  };
};

export const setTerminalContext = (next: TerminalContext): void => {
  const workspacePath = next.workspacePath?.trim() || undefined;
  const conversationId = next.conversationId?.trim() || undefined;
  if (contextState.workspacePath === workspacePath && contextState.conversationId === conversationId) return;
  contextState = { workspacePath, conversationId };
  for (const listener of Array.from(contextListeners)) listener();
};

export const useTerminalContext = (): TerminalContext =>
  useSyncExternalStore(subscribeTerminalContext, getTerminalContext, getTerminalContext);

/** Test hook: restore initial closed state. */
export const resetTerminalPanelStateForTest = (): void => {
  state = { open: false, height: TERMINAL_PANEL_DEFAULT_HEIGHT };
  contextState = {};
  listeners.clear();
  contextListeners.clear();
};
