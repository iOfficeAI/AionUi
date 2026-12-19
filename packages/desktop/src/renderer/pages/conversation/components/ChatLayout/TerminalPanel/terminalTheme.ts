/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITheme } from '@xterm/xterm';

/** Shared dark terminal palette used by the bottom dock (user + agent views). */
export const TERMINAL_THEME: ITheme = {
  background: '#0c0f14',
  foreground: '#d7dee8',
  cursor: '#7dd3fc',
  cursorAccent: '#0c0f14',
  selectionBackground: 'rgba(125, 211, 252, 0.28)',
  black: '#1b1f27',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#d7dee8',
  brightBlack: '#5b6677',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#f8fafc',
};

export const TERMINAL_FONT_FAMILY =
  "'JetBrains Mono', 'SFMono-Regular', 'SF Mono', Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

export const TERMINAL_ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
} as const;
