/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * MCP App iframe host.
 *
 * Covers the security-relevant contract: views are sandboxed, only messages
 * from the view's own `contentWindow` are dispatched, notifications get no
 * reply, and returned UI actions are executed exactly once.
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import McpAppView from '@/renderer/components/mcp/McpAppView';

const {
  catalogMock,
  openViewMock,
  readResourceMock,
  rpcMock,
  closeViewMock,
  prefillMock,
  sendMessageMock,
  openExternalMock,
  serverEventListenerMock,
} = vi.hoisted(() => ({
  catalogMock: vi.fn(),
  openViewMock: vi.fn(),
  readResourceMock: vi.fn(),
  rpcMock: vi.fn(),
  closeViewMock: vi.fn(),
  prefillMock: vi.fn(),
  sendMessageMock: vi.fn(),
  openExternalMock: vi.fn(),
  serverEventListenerMock: vi.fn(),
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  conversation: { sendMessage: { invoke: sendMessageMock } },
  mcpAppsService: {
    catalog: { invoke: catalogMock },
    openView: { invoke: openViewMock },
    readResource: { invoke: readResourceMock },
    rpc: { invoke: rpcMock },
    closeView: { invoke: closeViewMock },
    serverEvent: { on: serverEventListenerMock },
  },
}));

vi.mock('@/renderer/hooks/chat/useSendBoxDraft', () => ({
  requestConversationSendBoxPrefill: prefillMock,
}));

vi.mock('@/renderer/utils/platform', () => ({
  openExternalUrl: openExternalMock,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

vi.mock('@arco-design/web-react', () => ({
  Spin: () => <span data-testid='spin' />,
  Alert: ({ content, action }: { content?: React.ReactNode; action?: React.ReactNode }) => (
    <div data-testid='alert'>
      {content}
      {action}
    </div>
  ),
  Button: ({ children, onClick, icon, ...props }: React.ComponentProps<'button'> & { icon?: React.ReactNode }) => (
    <button type='button' onClick={onClick} {...props}>
      {icon}
      {children}
    </button>
  ),
  Modal: ({
    visible,
    children,
    okText,
    cancelText,
    onOk,
    onCancel,
  }: {
    visible?: boolean;
    children?: React.ReactNode;
    okText?: React.ReactNode;
    cancelText?: React.ReactNode;
    onOk?: () => void;
    onCancel?: () => void;
  }) =>
    visible ? (
      <div data-testid='modal'>
        {children}
        <button type='button' onClick={onOk}>
          {okText}
        </button>
        <button type='button' onClick={onCancel}>
          {cancelText}
        </button>
      </div>
    ) : null,
}));

vi.mock('@icon-park/react', () => ({
  Close: () => <span />,
  Refresh: () => <span />,
}));

const app = {
  serverName: 'demo',
  toolName: 'render_demo',
  resourceUri: 'ui://demo/app.html',
  title: 'Demo App',
};

const descriptor = {
  server_id: 'mcp_1',
  server_name: 'demo',
  tool_name: 'render_demo',
  resourceUri: 'ui://demo/app.html',
  title: 'Demo App',
};

const readyView = {
  view_id: 'view-1',
  token: 'token-1',
  server_id: 'mcp_1',
  server_name: 'demo',
  tool_name: 'render_demo',
  resourceUri: 'ui://demo/app.html',
  mimeType: 'text/html;profile=mcp-app',
};

const renderReady = async (conversationId = 'conv-1') => {
  render(<McpAppView app={app} conversationId={conversationId} />);
  const frame = (await screen.findByTitle('Demo App')) as HTMLIFrameElement;
  // `findByTitle` can resolve before React flushes passive effects; the RPC
  // listener is registered there, so flush before dispatching messages.
  await act(async () => {});
  return frame;
};

const dispatchViewMessage = async (frame: HTMLIFrameElement, data: unknown) => {
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow }));
  });
};

describe('McpAppView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    catalogMock.mockResolvedValue([descriptor]);
    openViewMock.mockResolvedValue(readyView);
    readResourceMock.mockResolvedValue({
      server_id: 'mcp_1',
      uri: 'ui://demo/app.html',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><head></head><body>app</body></html>',
    });
    rpcMock.mockImplementation(async (envelope: { request: { id?: unknown } }) => ({
      jsonrpc: '2.0',
      id: envelope.request.id,
      result: {},
    }));
    closeViewMock.mockResolvedValue(undefined);
    sendMessageMock.mockResolvedValue(undefined);
    openExternalMock.mockResolvedValue(undefined);
    serverEventListenerMock.mockReturnValue(() => {});
  });

  it('opens the view, loads the resource into a sandboxed iframe', async () => {
    const frame = await renderReady();

    expect(catalogMock).toHaveBeenCalled();
    expect(openViewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        server_id: 'mcp_1',
        tool_name: 'render_demo',
        resourceUri: 'ui://demo/app.html',
        conversation_id: 'conv-1',
        hostContext: expect.objectContaining({ theme: expect.any(String) }),
      })
    );
    expect(readResourceMock).toHaveBeenCalledWith({ server_id: 'mcp_1', uri: 'ui://demo/app.html' });
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy');
    expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'");
    expect(frame.getAttribute('srcdoc')).toContain('app');
  });

  it('extends the sandbox CSP with the domains the app declares', async () => {
    readResourceMock.mockResolvedValueOnce({
      server_id: 'mcp_1',
      uri: 'ui://demo/app.html',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><head></head><body>app</body></html>',
      meta: { ui: { csp: { connectDomains: ['https://api.example.com'] } } },
    });
    const frame = await renderReady();

    expect(frame.getAttribute('srcdoc')).toContain('connect-src https://api.example.com');
  });

  it('closes the view on unmount', async () => {
    const { unmount } = render(<McpAppView app={app} conversationId='conv-1' />);
    await screen.findByTitle('Demo App');
    unmount();
    expect(closeViewMock).toHaveBeenCalledWith({ view_id: 'view-1' });
  });

  it('forwards view requests and posts the JSON-RPC reply back', async () => {
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, { jsonrpc: '2.0', id: 3, method: 'ui/initialize', params: { a: 1 } });

    await waitFor(() =>
      expect(rpcMock).toHaveBeenCalledWith(
        expect.objectContaining({
          view_id: 'view-1',
          token: 'token-1',
          request: expect.objectContaining({ method: 'ui/initialize', id: 3 }),
        })
      )
    );
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(expect.objectContaining({ jsonrpc: '2.0', id: 3, result: {} }), '*')
    );
  });

  it('drops messages that do not come from the view frame', async () => {
    const frame = await renderReady();

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { jsonrpc: '2.0', id: 1, method: 'ui/open-link' }, source: window })
      );
    });

    expect(rpcMock).not.toHaveBeenCalled();
    expect(frame.contentWindow).toBeDefined();
  });

  it('does not reply to notifications', async () => {
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });

    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));
    expect(postMock).not.toHaveBeenCalled();
  });

  it('forwards the originating tool result once the view initializes', async () => {
    render(
      <McpAppView
        app={{ ...app, meta: { claudeCode: { toolResponse: '{"view":"dashboard"}' } } }}
        conversationId='conv-1'
      />
    );
    const frame = (await screen.findByTitle('Demo App')) as HTMLIFrameElement;
    await act(async () => {});
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        {
          jsonrpc: '2.0',
          method: 'ui/notifications/tool-result',
          params: {
            content: [{ type: 'text', text: '{"view":"dashboard"}' }],
            structuredContent: { view: 'dashboard' },
          },
        },
        '*'
      )
    );
  });

  it('falls back to the raw output when the binding carries no payload', async () => {
    render(
      <McpAppView
        app={{ ...app, meta: { claudeCode: { toolName: 'mcp__demo__render_demo' } } }}
        rawOutput={'{"view":"topics"}'}
        conversationId='conv-1'
      />
    );
    const frame = (await screen.findByTitle('Demo App')) as HTMLIFrameElement;
    await act(async () => {});
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        {
          jsonrpc: '2.0',
          method: 'ui/notifications/tool-result',
          params: {
            content: [{ type: 'text', text: '{"view":"topics"}' }],
            structuredContent: { view: 'topics' },
          },
        },
        '*'
      )
    );
  });

  it('replies with a JSON-RPC error when the RPC fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    rpcMock.mockRejectedValueOnce(new Error('token expired'));
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, { jsonrpc: '2.0', id: 9, method: 'tools/call' });

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        expect.objectContaining({ jsonrpc: '2.0', id: 9, error: { code: -32603, message: 'token expired' } }),
        '*'
      )
    );
    consoleError.mockRestore();
  });

  it('wakes the agent by sending the view message', async () => {
    rpcMock.mockResolvedValueOnce({
      jsonrpc: '2.0',
      id: 1,
      result: {},
      action: { type: 'send_message', text: 'hello' },
    });
    const frame = await renderReady();

    await dispatchViewMessage(frame, { jsonrpc: '2.0', id: 1, method: 'ui/message', params: { content: [] } });

    await waitFor(() => expect(sendMessageMock).toHaveBeenCalledWith({ conversation_id: 'conv-1', input: 'hello' }));
    expect(prefillMock).not.toHaveBeenCalled();
  });

  it('falls back to the composer when waking the agent fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    sendMessageMock.mockRejectedValueOnce(new Error('backend offline'));
    rpcMock.mockResolvedValueOnce({
      jsonrpc: '2.0',
      id: 1,
      result: {},
      action: { type: 'send_message', text: 'hello' },
    });
    const frame = await renderReady();

    await dispatchViewMessage(frame, { jsonrpc: '2.0', id: 1, method: 'ui/message', params: { content: [] } });

    await waitFor(() => expect(prefillMock).toHaveBeenCalledWith('conv-1', 'hello'));
    consoleError.mockRestore();
  });

  it('executes open_link through the desktop shell', async () => {
    rpcMock.mockResolvedValueOnce({
      jsonrpc: '2.0',
      id: 1,
      result: {},
      action: { type: 'open_link', url: 'https://example.com/doc' },
    });
    const frame = await renderReady();

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/open-link',
      params: { url: 'https://example.com/doc' },
    });

    await waitFor(() => expect(openExternalMock).toHaveBeenCalledWith('https://example.com/doc'));
  });

  it('executes resize by setting the iframe height', async () => {
    rpcMock.mockResolvedValueOnce({ jsonrpc: '2.0', id: 1, result: {}, action: { type: 'resize', height: 512 } });
    const frame = await renderReady();

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/notifications/size-changed',
      params: { height: 512 },
    });

    await waitFor(() => expect(frame.style.height).toBe('512px'));
  });

  it('switches to fullscreen when the view requests it', async () => {
    rpcMock.mockResolvedValueOnce({
      jsonrpc: '2.0',
      id: 1,
      result: { displayMode: 'fullscreen' },
      action: { type: 'set_display_mode', mode: 'fullscreen' },
    });
    const frame = await renderReady();

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/request-display-mode',
      params: { displayMode: 'fullscreen' },
    });

    await waitFor(() => expect(screen.getByTestId('mcp-app-view')).toHaveAttribute('data-display-mode', 'fullscreen'));
  });

  it('prepends the model context to the next composer prefill', async () => {
    rpcMock
      .mockResolvedValueOnce({
        jsonrpc: '2.0',
        id: 1,
        result: {},
        action: { type: 'update_model_context', text: 'filters: open' },
      })
      .mockResolvedValueOnce({
        jsonrpc: '2.0',
        id: 2,
        result: {},
        action: { type: 'send_message', text: 'show them' },
      });
    const frame = await renderReady();

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/update-model-context',
      params: { content: 'filters: open' },
    });
    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(1));

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 2,
      method: 'ui/message',
      params: { content: 'show them' },
    });

    await waitFor(() =>
      expect(sendMessageMock).toHaveBeenCalledWith({
        conversation_id: 'conv-1',
        input: 'filters: open\n\nshow them',
      })
    );
  });

  it('shows the not-found state when the catalog has no matching app', async () => {
    catalogMock.mockResolvedValueOnce([]);
    render(<McpAppView app={app} />);

    expect(await screen.findByText('acp.mcpApp.not_found')).toBeInTheDocument();
    expect(openViewMock).not.toHaveBeenCalled();
  });

  it('forwards server notifications for the view to the iframe', async () => {
    let listener: ((event: unknown) => void) | undefined;
    serverEventListenerMock.mockImplementation((callback: (event: unknown) => void) => {
      listener = callback;
      return () => {};
    });
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await act(async () => {
      listener?.({
        user_id: 'user-1',
        server_id: 'mcp_1',
        server_name: 'demo',
        type: 'resource_updated',
        method: 'notifications/resources/updated',
        params: { uri: 'ui://demo/app.html' },
        received_at: 1,
      });
    });

    expect(postMock).toHaveBeenCalledWith(
      {
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: { uri: 'ui://demo/app.html' },
      },
      '*'
    );
  });

  it('ignores server notifications from other servers', async () => {
    let listener: ((event: unknown) => void) | undefined;
    serverEventListenerMock.mockImplementation((callback: (event: unknown) => void) => {
      listener = callback;
      return () => {};
    });
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await act(async () => {
      listener?.({
        user_id: 'user-1',
        server_id: 'mcp_other',
        server_name: 'other',
        type: 'tools_list_changed',
        method: 'notifications/tools/list_changed',
        received_at: 1,
      });
    });

    expect(postMock).not.toHaveBeenCalled();
  });

  it('asks for confirmation before replaying a mutating tool call', async () => {
    rpcMock
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 5, error: { code: -32003, message: 'requires user confirmation' } })
      .mockResolvedValueOnce({ jsonrpc: '2.0', id: 5, result: { ok: true } });
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'delete_all' },
    });

    const allow = await screen.findByText('acp.mcpApp.confirm');
    await act(async () => {
      allow.click();
    });

    await waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    expect(rpcMock.mock.calls[1][0]).toEqual(expect.objectContaining({ confirmed: true }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(expect.objectContaining({ id: 5, result: { ok: true } }), '*')
    );
  });

  it('replies with a user-denied error when the tool call is rejected', async () => {
    rpcMock.mockResolvedValueOnce({
      jsonrpc: '2.0',
      id: 5,
      error: { code: -32003, message: 'requires user confirmation' },
    });
    const frame = await renderReady();
    const postMock = vi.spyOn(frame.contentWindow!, 'postMessage');

    await dispatchViewMessage(frame, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'delete_all' },
    });

    const deny = await screen.findByText('acp.mcpApp.deny');
    await act(async () => {
      deny.click();
    });

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 5, error: expect.objectContaining({ code: -32004 }) }),
        '*'
      )
    );
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('shows an error and retries after a failed open', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    openViewMock.mockRejectedValueOnce(new Error('server offline'));
    render(<McpAppView app={app} conversationId='conv-1' />);

    expect(await screen.findByText('acp.mcpApp.error')).toBeInTheDocument();
    const retry = screen.getByText('acp.mcpApp.retry');
    await act(async () => {
      retry.click();
    });

    expect(await screen.findByTitle('Demo App')).toBeInTheDocument();
    consoleError.mockRestore();
  });
});
