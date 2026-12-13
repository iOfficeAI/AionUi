/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { BackendHttpError } from '@/common/adapter/httpBridge';
import type { IMcpServer } from '@/common/config/storage';

const { mcpServiceMock, messageMock } = vi.hoisted(() => ({
  mcpServiceMock: {
    createServer: { invoke: vi.fn() },
    updateServer: { invoke: vi.fn() },
    deleteServer: { invoke: vi.fn() },
    importServers: { invoke: vi.fn() },
    toggleServer: { invoke: vi.fn() },
  },
  messageMock: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: messageMock,
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  mcpService: mcpServiceMock,
}));

import { useMcpServerCRUD } from '@/renderer/hooks/mcp/useMcpServerCRUD';

const baseServer: IMcpServer = {
  id: 'atlassian-rovo',
  name: 'Atlassian Rovo',
  enabled: true,
  managed: true,
  transport: {
    type: 'streamable_http',
    url: 'https://mcp.atlassian.com/v1/mcp',
  },
  tools: [{ name: 'search', description: 'Search docs' }],
  created_at: 1,
  updated_at: 1,
  original_json: '{}',
};

describe('useMcpServerCRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('toggles a server and preserves cached tools while updating enabled state', async () => {
    let servers: IMcpServer[] = [baseServer];
    const saveMcpServers = vi.fn(async (next: IMcpServer[] | ((prev: IMcpServer[]) => IMcpServer[])) => {
      servers = typeof next === 'function' ? next(servers) : next;
    });
    mcpServiceMock.toggleServer.invoke.mockResolvedValueOnce({
      ...baseServer,
      enabled: false,
      tools: undefined,
    });

    const { result } = renderHook(() => useMcpServerCRUD(saveMcpServers));
    const updated = await act(async () => result.current.handleToggleMcpServer(baseServer.id));

    expect(updated?.enabled).toBe(false);
    expect(servers[0].enabled).toBe(false);
    expect(servers[0].tools).toEqual(baseServer.tools);
  });

  it('shows the managed-only policy message when toggling fails with HTTP 403 and no backend message', async () => {
    const saveMcpServers = vi.fn(async () => undefined);
    mcpServiceMock.toggleServer.invoke.mockRejectedValueOnce(
      new BackendHttpError({ method: 'POST', path: '/api/mcp/servers/s1/toggle', status: 403, body: '' })
    );

    const { result } = renderHook(() => useMcpServerCRUD(saveMcpServers));
    const updated = await act(async () => result.current.handleToggleMcpServer(baseServer.id));

    expect(updated).toBeUndefined();
    expect(messageMock.error).toHaveBeenCalledWith('settings.mcpPolicyForbidden');
  });

  it('removes a deleted server on success and shows backend message on 403 failure', async () => {
    let servers: IMcpServer[] = [baseServer];
    const saveMcpServers = vi.fn(async (next: IMcpServer[] | ((prev: IMcpServer[]) => IMcpServer[])) => {
      servers = typeof next === 'function' ? next(servers) : next;
    });
    mcpServiceMock.deleteServer.invoke.mockResolvedValueOnce(undefined);

    const { result } = renderHook(() => useMcpServerCRUD(saveMcpServers));
    await act(async () => result.current.handleDeleteMcpServer(baseServer.id));

    expect(servers).toEqual([]);
    expect(messageMock.success).toHaveBeenCalledWith('settings.mcpDeleted');

    mcpServiceMock.deleteServer.invoke.mockRejectedValueOnce(
      new BackendHttpError({
        method: 'DELETE',
        path: '/api/mcp/servers/atlassian-rovo',
        status: 403,
        body: 'Managed server cannot be deleted',
      })
    );
    await act(async () => result.current.handleDeleteMcpServer(baseServer.id));

    expect(messageMock.error).toHaveBeenCalledWith('Managed server cannot be deleted');
  });

  it('surfaces policy forbidden errors when add, edit, or batch import is blocked with HTTP 403', async () => {
    const saveMcpServers = vi.fn(async () => undefined);
    const forbidden = () => new BackendHttpError({ method: 'POST', path: '/api/mcp/servers', status: 403, body: '' });
    mcpServiceMock.createServer.invoke.mockRejectedValueOnce(forbidden());
    mcpServiceMock.updateServer.invoke.mockRejectedValueOnce(forbidden());
    mcpServiceMock.importServers.invoke.mockRejectedValueOnce(forbidden());

    const serverInput = {
      name: 'User Server',
      enabled: true,
      transport: baseServer.transport,
      original_json: '{}',
    };

    const { result } = renderHook(() => useMcpServerCRUD(saveMcpServers));

    expect(await act(async () => result.current.handleAddMcpServer(serverInput))).toBeUndefined();
    expect(await act(async () => result.current.handleEditMcpServer(baseServer, serverInput))).toBeUndefined();
    expect(await act(async () => result.current.handleBatchImportMcpServers([serverInput]))).toEqual([]);
    expect(messageMock.error).toHaveBeenCalledTimes(3);
  });
});
