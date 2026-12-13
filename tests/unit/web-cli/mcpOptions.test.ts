/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveMcpCatalog,
  resolveMcpPolicy,
  resolvePublicOrigin,
  type CliFlags,
} from '../../../packages/web-cli/src/mcpOptions.js';

describe('resolvePublicOrigin', () => {
  it('prefers the --public-origin CLI flag over AIONUI_PUBLIC_ORIGIN', () => {
    const flags: CliFlags = new Map([['public-origin', ' https://aion.example.com ']]);
    expect(resolvePublicOrigin(flags, { AIONUI_PUBLIC_ORIGIN: 'https://env.example.com' })).toBe(
      'https://aion.example.com'
    );
  });

  it('falls back to AIONUI_PUBLIC_ORIGIN when the CLI flag is absent', () => {
    expect(resolvePublicOrigin(new Map(), { AIONUI_PUBLIC_ORIGIN: 'https://env.example.com' })).toBe(
      'https://env.example.com'
    );
  });

  it('returns undefined when both CLI flag and env var are empty or whitespace', () => {
    const flags: CliFlags = new Map([['public-origin', '   ']]);
    expect(resolvePublicOrigin(flags, { AIONUI_PUBLIC_ORIGIN: 'https://env.example.com' })).toBeUndefined();
    expect(resolvePublicOrigin(new Map(), { AIONUI_PUBLIC_ORIGIN: '   ' })).toBeUndefined();
  });
});

describe('resolveMcpPolicy', () => {
  it('accepts managed-only and standard from CLI flag or env var', () => {
    expect(resolveMcpPolicy(new Map([['mcp-policy', 'managed-only']]), {})).toBe('managed-only');
    expect(resolveMcpPolicy(new Map(), { AIONUI_MCP_POLICY: 'standard' })).toBe('standard');
  });

  it('returns undefined when unset or blank', () => {
    expect(resolveMcpPolicy(new Map(), {})).toBeUndefined();
    expect(resolveMcpPolicy(new Map(), { AIONUI_MCP_POLICY: '  ' })).toBeUndefined();
  });

  it('throws a descriptive error for unsupported policy values', () => {
    expect(() => resolveMcpPolicy(new Map([['mcp-policy', 'readonly']]), {})).toThrow(
      'invalid --mcp-policy value "readonly"'
    );
  });
});

describe('resolveMcpCatalog', () => {
  it('resolves relative catalog paths against the current working directory', () => {
    const result = resolveMcpCatalog(new Map([['mcp-catalog', './catalog/managed.json']]), {});
    expect(result).toBe(path.resolve('./catalog/managed.json'));
  });

  it('falls back to AIONUI_MCP_CATALOG when CLI flag is absent', () => {
    const result = resolveMcpCatalog(new Map(), { AIONUI_MCP_CATALOG: '/etc/aionui/mcp.json' });
    expect(result).toBe(path.resolve('/etc/aionui/mcp.json'));
  });

  it('returns undefined when neither CLI flag nor env var provides a non-empty path', () => {
    expect(resolveMcpCatalog(new Map([['mcp-catalog', '  ']]), {})).toBeUndefined();
    expect(resolveMcpCatalog(new Map(), {})).toBeUndefined();
  });
});
