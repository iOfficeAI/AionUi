/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { IMcpServer } from '@/common/config/storage';
import type { McpOAuthStatus } from '@/renderer/hooks/mcp/useMcpOAuth';

const mockState = vi.hoisted(() => ({
  mcpServers: [] as IMcpServer[],
  isManagedOnly: false,
  oauthStatus: {} as Record<string, McpOAuthStatus>,
  loggingIn: {} as Record<string, boolean>,
  loggingOut: {} as Record<string, boolean>,
  isRuntimeReloading: false,
  login: vi.fn(),
  logout: vi.fn(),
  cancelLogin: vi.fn(),
  handleToggleMcpServer: vi.fn(),
  copyText: vi.fn(),
  messageSuccess: vi.fn(),
  messageError: vi.fn(),
  arcoMessageError: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@/renderer/utils/ui/clipboard', () => ({
  copyText: (...args: unknown[]) => mockState.copyText(...args),
}));

vi.mock('@/renderer/hooks/mcp', () => ({
  useMcpServers: () => ({
    mcpServers: mockState.mcpServers,
    extensionMcpServers: [],
    mcpPolicy: mockState.isManagedOnly ? 'managed-only' : 'standard',
    isManagedOnly: mockState.isManagedOnly,
    saveMcpServers: vi.fn(() => Promise.resolve()),
    setMcpServers: vi.fn(),
    isMcpServersLoading: false,
  }),
  useMcpConnection: () => ({
    testingServers: {},
    handleTestMcpConnection: vi.fn(),
    handleTestMcpConnections: vi.fn(),
  }),
  useMcpModal: () => ({
    showMcpModal: false,
    editingMcpServer: undefined,
    deleteConfirmVisible: false,
    serverToDelete: undefined,
    mcpCollapseKey: [],
    showAddMcpModal: vi.fn(),
    showEditMcpModal: vi.fn(),
    hideMcpModal: vi.fn(),
    showDeleteConfirm: vi.fn(),
    hideDeleteConfirm: vi.fn(),
    toggleServerCollapse: vi.fn(),
  }),
  useMcpServerCRUD: () => ({
    handleAddMcpServer: vi.fn(),
    handleBatchImportMcpServers: vi.fn(),
    handleEditMcpServer: vi.fn(),
    handleDeleteMcpServer: vi.fn(),
    handleToggleMcpServer: mockState.handleToggleMcpServer,
  }),
  useMcpOAuth: () => ({
    oauthStatus: mockState.oauthStatus,
    loggingIn: mockState.loggingIn,
    loggingOut: mockState.loggingOut,
    isRuntimeReloading: mockState.isRuntimeReloading,
    checkOAuthStatus: vi.fn(),
    cancelLogin: mockState.cancelLogin,
    markLoginRequired: vi.fn(),
    clearLoginRequired: vi.fn(),
    login: mockState.login,
    logout: mockState.logout,
  }),
}));

vi.mock('@/renderer/pages/settings/components/AddMcpServerModal', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/settings/ToolsSettings/McpServerToolsList', () => ({
  default: () => null,
}));

vi.mock('@/renderer/components/base/AionCollapse', () => {
  const Item = ({ header, children }: { header: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      <div>{header}</div>
      <div>{children}</div>
    </div>
  );
  const Collapse = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { default: Object.assign(Collapse, { Item }) };
});

vi.mock('@/renderer/components/base/AionModal', () => ({
  default: ({ visible, children }: { visible: boolean; children?: React.ReactNode }) =>
    visible ? <div>{children}</div> : null,
}));

vi.mock('@icon-park/react', () => ({
  Plus: () => <span>plus</span>,
  Down: () => <span>down</span>,
  Login: () => <span>login</span>,
  Logout: () => <span>logout</span>,
  Check: () => <span>check</span>,
  CheckOne: () => <span>check-one</span>,
  CloseOne: () => <span>close-one</span>,
  CloseSmall: () => <span>close-small</span>,
  Info: () => <span>info</span>,
  LoadingOne: () => <span>loading-one</span>,
  Refresh: () => <span>refresh</span>,
  SettingOne: () => <span>setting-one</span>,
  Write: () => <span>write</span>,
  DeleteFour: () => <span>delete</span>,
  Copy: () => <span>copy</span>,
  Link: () => <span>link</span>,
  LinkOne: () => <span>link-one</span>,
  Close: () => <span>close</span>,
}));

vi.mock('@arco-design/web-react', () => {
  const Button = ({
    children,
    icon,
    onClick,
    disabled,
    loading: _loading,
    ...rest
  }: {
    children?: React.ReactNode;
    icon?: React.ReactNode;
    onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
    disabled?: boolean;
    loading?: boolean;
    [key: string]: unknown;
  }) => (
    <button type='button' disabled={disabled} onClick={onClick} {...rest}>
      {icon}
      {children}
    </button>
  );
  const Tag = ({ children }: { children?: React.ReactNode }) => <span>{children}</span>;
  const Tooltip = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  const Switch = ({
    checked,
    onChange,
    ...rest
  }: {
    checked?: boolean;
    onChange?: (val: boolean) => void;
    [key: string]: unknown;
  }) => (
    <input
      type='checkbox'
      role='switch'
      checked={Boolean(checked)}
      onChange={(e) => onChange?.(e.target.checked)}
      {...rest}
    />
  );
  const Dropdown = ({ children, droplist }: { children?: React.ReactNode; droplist?: React.ReactNode }) => (
    <div>
      {children}
      {droplist}
    </div>
  );
  const Menu = Object.assign(({ children }: { children?: React.ReactNode }) => <div>{children}</div>, {
    Item: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
      <button type='button' onClick={onClick}>
        {children}
      </button>
    ),
  });
  const Popover = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  const Message = {
    success: vi.fn(),
    error: (...args: unknown[]) => mockState.arcoMessageError(...args),
  };
  const Collapse = Object.assign(({ children }: { children?: React.ReactNode }) => <div>{children}</div>, {
    Item: ({ header, children }: { header?: React.ReactNode; children?: React.ReactNode }) => (
      <div>
        <div>{header}</div>
        <div>{children}</div>
      </div>
    ),
  });
  const Modal = ({ visible, children }: { visible?: boolean; children?: React.ReactNode }) =>
    visible ? <div>{children}</div> : null;
  return { Button, Tag, Tooltip, Popover, Message, Modal, Switch, Dropdown, Menu, Collapse };
});

import McpManagement from '@/renderer/pages/settings/ToolsSettings/McpManagement';

const managedOAuthServer: IMcpServer = {
  id: 'atlassian-rovo',
  name: 'Atlassian Rovo',
  enabled: true,
  managed: true,
  auth_mode: 'oauth2',
  allow_user_toggle: true,
  transport: {
    type: 'streamable_http',
    url: 'https://mcp.atlassian.com/v1/mcp',
  },
  created_at: 1,
  updated_at: 1,
  original_json: '{}',
};

const messageApi = {
  success: (...args: unknown[]) => mockState.messageSuccess(...args),
  error: (...args: unknown[]) => mockState.messageError(...args),
  warning: vi.fn(),
  info: vi.fn(),
} as unknown as Parameters<typeof McpManagement>[0]['message'];

describe('McpManagement policy gating and OAuth UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.mcpServers = [managedOAuthServer];
    mockState.isManagedOnly = false;
    mockState.oauthStatus = {};
    mockState.loggingIn = {};
    mockState.loggingOut = {};
    mockState.isRuntimeReloading = false;
    mockState.login.mockResolvedValue({ success: true });
    mockState.logout.mockResolvedValue({ success: true });
    mockState.copyText.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('hides Add, Edit, and Delete controls in managed-only mode while keeping Connect and Toggle', () => {
    mockState.isManagedOnly = true;
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: true,
        isAuthenticated: false,
      },
    };

    render(<McpManagement message={messageApi} />);

    expect(screen.getByText('settings.mcpManagedOnlyBadge')).toBeTruthy();
    expect(screen.queryByText('settings.mcpAddServer')).toBeNull();
    expect(screen.getByText('settings.mcpLogin')).toBeTruthy();

    fireEvent.click(screen.getByRole('switch'));
    expect(mockState.handleToggleMcpServer).toHaveBeenCalledWith(managedOAuthServer.id);
  });

  it('shows Add and Edit/Delete controls in standard mode for editable user servers', () => {
    mockState.isManagedOnly = false;
    mockState.mcpServers = [{ ...managedOAuthServer, managed: false }];

    render(<McpManagement message={messageApi} />);

    expect(screen.getByText('settings.mcpAddServer')).toBeTruthy();
    expect(screen.getByText('write')).toBeTruthy();
    expect(screen.getByText('delete')).toBeTruthy();
  });

  it('renders the copyable pending-OAuth fallback banner with popup-blocked guidance and cancel action', async () => {
    mockState.isManagedOnly = true;
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: true,
        isAuthenticated: false,
        pendingAuthorizeUrl: 'https://auth.atlassian.com/authorize?state=xyz',
        popupBlocked: true,
      },
    };

    render(<McpManagement message={messageApi} />);

    expect(screen.getByTestId(`mcp-oauth-fallback-${managedOAuthServer.id}`)).toBeTruthy();
    expect(screen.getByText('settings.mcpOAuthPopupBlocked')).toBeTruthy();

    fireEvent.click(screen.getByText('common.copy'));
    await waitFor(() =>
      expect(mockState.copyText).toHaveBeenCalledWith('https://auth.atlassian.com/authorize?state=xyz')
    );

    fireEvent.click(screen.getByText('common.cancel'));
    expect(mockState.cancelLogin).toHaveBeenCalledWith(managedOAuthServer.id);
  });

  it('renders live-reload banner when MCP runtime reload is active', () => {
    mockState.isRuntimeReloading = true;
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: false,
        isAuthenticated: true,
        isReloading: true,
      },
    };

    render(<McpManagement message={messageApi} />);

    expect(screen.getByTestId('mcp-runtime-reloading-banner')).toBeTruthy();
    expect(screen.getAllByText('settings.mcpOAuthReloadingChat').length).toBeGreaterThanOrEqual(2);
  });

  it('surfaces an error message when Disconnect fails', async () => {
    mockState.isManagedOnly = true;
    mockState.logout.mockResolvedValue({ success: false, error: 'token revoke failed' });
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: false,
        isAuthenticated: true,
      },
    };

    render(<McpManagement message={messageApi} />);

    fireEvent.click(screen.getByText('settings.mcpOAuthDisconnect'));

    await waitFor(() => expect(mockState.messageError).toHaveBeenCalledWith('Atlassian Rovo: token revoke failed'));
  });

  it('shows success toast on Disconnect and renders Reconnect state when needsReauth is true', async () => {
    mockState.isManagedOnly = true;
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: true,
        needsReauth: true,
        isAuthenticated: false,
      },
    };

    const { rerender } = render(<McpManagement message={messageApi} />);
    expect(screen.getByText('settings.mcpOAuthNeedsReconnect')).toBeTruthy();

    fireEvent.click(screen.getByText('settings.mcpOAuthReconnect'));
    await waitFor(() => expect(mockState.login).toHaveBeenCalledWith(managedOAuthServer));

    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: false,
        isAuthenticated: true,
      },
    };
    rerender(<McpManagement message={messageApi} />);
    fireEvent.click(screen.getByText('settings.mcpOAuthDisconnect'));

    await waitFor(() =>
      expect(mockState.messageSuccess).toHaveBeenCalledWith('Atlassian Rovo: settings.mcpOAuthLogoutSuccess')
    );
  });

  it('shows copy error feedback when copying the pending authorization URL fails', async () => {
    mockState.copyText.mockRejectedValueOnce(new Error('clipboard unavailable'));
    mockState.oauthStatus = {
      [managedOAuthServer.id]: {
        isChecking: false,
        needsLogin: true,
        isAuthenticated: false,
        pendingAuthorizeUrl: 'https://auth.atlassian.com/authorize?state=copy-fail',
        popupBlocked: false,
      },
    };

    render(<McpManagement message={messageApi} />);
    expect(screen.getByText('settings.mcpOAuthWaitingForCallback')).toBeTruthy();

    fireEvent.click(screen.getByText('common.copy'));
    await waitFor(() => expect(mockState.arcoMessageError).toHaveBeenCalledWith('common.copyFailed'));
  });
});
