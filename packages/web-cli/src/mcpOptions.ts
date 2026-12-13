/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { McpPolicyMode } from '@aionui/web-host';
import path from 'node:path';

export type CliFlags = Map<string, string | true>;

export function resolvePublicOrigin(flags: CliFlags, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const cli = flags.get('public-origin');
  const raw = typeof cli === 'string' ? cli : env.AIONUI_PUBLIC_ORIGIN;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function resolveMcpPolicy(flags: CliFlags, env: NodeJS.ProcessEnv = process.env): McpPolicyMode | undefined {
  const cli = flags.get('mcp-policy');
  const raw = typeof cli === 'string' ? cli : env.AIONUI_MCP_POLICY;
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed === 'standard' || trimmed === 'managed-only') {
    return trimmed;
  }
  throw new Error(`invalid --mcp-policy value "${trimmed}" (expected "standard" or "managed-only")`);
}

export function resolveMcpCatalog(flags: CliFlags, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const cli = flags.get('mcp-catalog');
  const raw = typeof cli === 'string' ? cli : env.AIONUI_MCP_CATALOG;
  const trimmed = raw?.trim();
  return trimmed ? path.resolve(trimmed) : undefined;
}
