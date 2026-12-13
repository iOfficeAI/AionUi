/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const { getClientBusinessSettingMock, mcpServiceMock } = vi.hoisted(() => ({
  getClientBusinessSettingMock: vi.fn(),
  mcpServiceMock: {
    listServers: { invoke: vi.fn() },
    listServersWithMeta: { invoke: vi.fn() },
    getConfig: { invoke: vi.fn() },
  },
}));

vi.mock('@/renderer/services/clientBusinessSettings', () => ({
  getClientBusinessSetting: getClientBusinessSettingMock,
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  mcpService: mcpServiceMock,
}));

import {
  ensureBackendMcpCatalog,
  isMcpServerReadOnly,
  normalizeMcpCatalogResponse,
} from '@/renderer/hooks/mcp/catalog';

describe('ensureBackendMcpCatalog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getClientBusinessSettingMock.mockResolvedValue([]);
    mcpServiceMock.getConfig.invoke.mockResolvedValue({ mcp_policy: 'standard' });
    const defaultServers = [
      {
        id: 'user-1',
        name: 'user one',
        enabled: true,
        transport: { type: 'stdio', command: 'user', args: [] },
        created_at: 2,
        updated_at: 2,
        original_json: '{}',
        builtin: false,
      },
    ];
    mcpServiceMock.listServers.invoke.mockResolvedValue(defaultServers);
    mcpServiceMock.listServersWithMeta.invoke.mockResolvedValue(defaultServers);
  });

  it('reads MCP catalog from backend settings without falling back to configService', async () => {
    getClientBusinessSettingMock.mockResolvedValue([
      {
        id: 'builtin-1',
        name: 'builtin one',
        enabled: true,
        transport: { type: 'stdio', command: 'builtin', args: [] },
        created_at: 1,
        updated_at: 1,
        original_json: '{}',
        builtin: true,
      },
    ]);

    const result = await ensureBackendMcpCatalog();

    expect(result.userServers).toHaveLength(1);
    expect(result.builtinServers).toHaveLength(1);
    expect(result.allServers).toHaveLength(2);
  });

  it('does not re-import legacy user MCP rows from backend client settings at runtime', async () => {
    getClientBusinessSettingMock.mockResolvedValue([
      {
        id: 'legacy-user-1',
        name: 'legacy user server',
        enabled: true,
        transport: { type: 'stdio', command: 'legacy-user', args: [] },
        created_at: 1,
        updated_at: 1,
        original_json: '{}',
        builtin: false,
      },
    ]);
    mcpServiceMock.listServers.invoke.mockResolvedValue([]);
    mcpServiceMock.listServersWithMeta.invoke.mockResolvedValue([]);

    const result = await ensureBackendMcpCatalog();

    expect(result.userServers).toEqual([]);
    expect(result.builtinServers).toEqual([]);
    expect(result.allServers).toEqual([]);
  });

  it('resolves managed-only policy from envelope response without calling getConfig', async () => {
    mcpServiceMock.listServersWithMeta.invoke.mockResolvedValue({
      servers: [],
      mcpPolicy: 'managed-only',
    });

    const result = await ensureBackendMcpCatalog();

    expect(result.mcpPolicy).toBe('managed-only');
    expect(mcpServiceMock.getConfig.invoke).not.toHaveBeenCalled();
  });

  it('falls back to /api/config when listServersWithMeta returns a legacy array', async () => {
    mcpServiceMock.getConfig.invoke.mockResolvedValue({ mcp_policy: 'managed-only' });

    const result = await ensureBackendMcpCatalog();

    expect(result.mcpPolicy).toBe('managed-only');
    expect(mcpServiceMock.getConfig.invoke).toHaveBeenCalledTimes(1);
  });

  it('defaults mcpPolicy to standard when /api/config rejects on legacy backends', async () => {
    mcpServiceMock.getConfig.invoke.mockRejectedValue(new Error('404 Not Found'));

    const result = await ensureBackendMcpCatalog();

    expect(result.mcpPolicy).toBe('standard');
  });
});

describe('normalizeMcpCatalogResponse and isMcpServerReadOnly', () => {
  it('parses both legacy array and envelope responses and ignores unknown policy values', () => {
    expect(normalizeMcpCatalogResponse({ servers: [], mcpPolicy: 'unknown' as never })).toEqual({
      servers: [],
      mcpPolicy: undefined,
    });
    expect(normalizeMcpCatalogResponse(null)).toEqual({
      servers: [],
    });
  });

  it('marks managed, builtin_readonly, or managed-only servers as read-only', () => {
    const baseServer = {
      id: 's1',
      name: 'Server',
      enabled: true,
      transport: { type: 'streamable_http' as const, url: 'https://mcp.example.com' },
      created_at: 1,
      updated_at: 1,
      original_json: '{}',
    };

    expect(isMcpServerReadOnly(baseServer, 'standard')).toBe(false);
    expect(isMcpServerReadOnly(baseServer, 'managed-only')).toBe(true);
    expect(isMcpServerReadOnly({ ...baseServer, managed: true }, 'standard')).toBe(true);
  });
});
