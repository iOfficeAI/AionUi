/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { conversation, mcpAppsService } from '@/common/adapter/ipcBridge';
import type { McpAppUiAction } from '@/common/types/mcp/mcpApps';
import { requestConversationSendBoxPrefill } from '@/renderer/hooks/chat/useSendBoxDraft';
import { useDocumentAppearance } from '@/renderer/hooks/ui/useDocumentAppearance';
import { openExternalUrl } from '@/renderer/utils/platform';
import { Alert, Button, Modal, Spin } from '@arco-design/web-react';
import { Close, Refresh } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildMcpAppErrorReply,
  buildMcpAppHostContext,
  buildMcpAppReply,
  buildMcpAppSrcDoc,
  buildMcpAppToolResult,
  clampMcpAppHeight,
  createMcpAppNonce,
  findMcpAppInCatalog,
  isMcpAppNotification,
  MCP_APP_DEFAULT_HEIGHT,
  MCP_APP_ERROR_CODES,
  normalizeMcpAppCsp,
  parseMcpAppMessage,
  type McpAppReference,
} from './mcpAppBridge';

export type McpAppViewProps = {
  /** Normalized `ui` reference from the ACP tool call. */
  app: McpAppReference;
  /** Raw tool output; fallback when the live binding drops the payload. */
  rawOutput?: unknown;
  conversationId?: string;
  onClose?: () => void;
};

type ViewState =
  | { status: 'opening' }
  | { status: 'ready'; viewId: string; token: string; serverId: string; srcDoc: string }
  | { status: 'error'; kind: 'not_found' | 'generic'; message: string };

/**
 * Sandboxed MCP App renderer.
 *
 * Opens a view through AionCore, loads the `ui://` resource into
 * `srcdoc`, and bridges the view's `postMessage` JSON-RPC to
 * `/api/mcp/apps/rpc`. The iframe runs with `sandbox="allow-scripts"`
 * (opaque origin, no same-origin access); inbound messages are accepted only
 * from this iframe's `contentWindow`, and Core re-validates every request.
 */
const McpAppView: React.FC<McpAppViewProps> = ({ app, rawOutput, conversationId, onClose }) => {
  const { t, i18n } = useTranslation();
  const theme = useDocumentAppearance();
  const [state, setState] = useState<ViewState>({ status: 'opening' });
  const [attempt, setAttempt] = useState(0);
  const [height, setHeight] = useState(MCP_APP_DEFAULT_HEIGHT);
  // A mutating tool call pauses here until the user approves or denies it.
  const [confirmation, setConfirmation] = useState<{ toolName: string; resolve: (approved: boolean) => void } | null>(
    null
  );
  const confirmToolCall = useCallback(
    (toolName: string) =>
      new Promise<boolean>((resolve) => {
        setConfirmation({ toolName, resolve });
      }),
    []
  );
  const resolveConfirmation = useCallback(
    (approved: boolean) => {
      if (!confirmation) return;
      confirmation.resolve(approved);
      setConfirmation(null);
    },
    [confirmation]
  );
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const viewRef = useRef<{ viewId: string; token: string } | null>(null);
  const nonceRef = useRef(createMcpAppNonce());
  const [displayMode, setDisplayMode] = useState<'inline' | 'fullscreen'>('inline');
  // Latest `ui/update-model-context` payload; rides along with the next
  // `ui/message` so the agent sees both in one turn.
  const modelContextRef = useRef<{ text?: string; structured?: unknown } | null>(null);
  const hostContext = useMemo(
    () => buildMcpAppHostContext({ theme, locale: i18n.language, displayMode }),
    [theme, i18n.language, displayMode]
  );
  // The open effect only needs the context at open time; later RPCs read the
  // latest value through their own effect dependencies.
  const hostContextRef = useRef(hostContext);
  hostContextRef.current = hostContext;
  // The originating tool result; data-driven views stay on their loading
  // screen until the host forwards it after `ui/initialize`.
  const toolResult = useMemo(() => buildMcpAppToolResult(app.meta, rawOutput), [app.meta, rawOutput]);
  const toolResultSentRef = useRef(false);

  // Open the view and fetch its document.
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'opening' });

    const open = async () => {
      try {
        const catalog = await mcpAppsService.catalog.invoke(undefined);
        if (cancelled) return;
        const descriptor = findMcpAppInCatalog(catalog, app);
        if (!descriptor) {
          setState({ status: 'error', kind: 'not_found', message: '' });
          return;
        }
        const view = await mcpAppsService.openView.invoke({
          server_id: descriptor.server_id,
          tool_name: descriptor.tool_name,
          ...(app.resourceUri ? { resourceUri: app.resourceUri } : {}),
          ...(conversationId ? { conversation_id: conversationId } : {}),
          hostContext: hostContextRef.current,
        });
        viewRef.current = { viewId: view.view_id, token: view.token };
        if (cancelled) return;
        const resource = await mcpAppsService.readResource.invoke({ server_id: view.server_id, uri: view.resourceUri });
        if (cancelled) return;
        // `_meta.ui.csp` (when declared) extends the sandbox policy with
        // app-approved HTTPS origins.
        const meta = resource.meta as { ui?: { csp?: unknown } } | undefined;
        setState({
          status: 'ready',
          viewId: view.view_id,
          token: view.token,
          serverId: view.server_id,
          srcDoc: buildMcpAppSrcDoc(resource.text, nonceRef.current, normalizeMcpAppCsp(meta?.ui?.csp)),
        });
      } catch (error) {
        if (cancelled) return;
        console.error('[McpAppView] Failed to open MCP app view:', error);
        setState({
          status: 'error',
          kind: 'generic',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    };

    void open();
    return () => {
      cancelled = true;
      // Close the view when the host unmounts or re-binds (idempotent server-side).
      const view = viewRef.current;
      viewRef.current = null;
      if (view) {
        void mcpAppsService.closeView.invoke({ view_id: view.viewId }).catch(() => {
          // The view idles out after 30 minutes; a failed close is not actionable.
        });
      }
    };
  }, [app.serverName, app.toolName, app.resourceUri, conversationId, attempt]);

  const executeAction = useCallback(
    (action: McpAppUiAction) => {
      switch (action.type) {
        case 'send_message': {
          if (!conversationId) {
            console.warn('[McpAppView] Dropping send_message action: no conversation bound to this view');
            return;
          }
          // Context the view declared for the model rides along with the
          // message so the agent sees both.
          const context = modelContextRef.current?.text;
          const text = context ? `${context}\n\n${action.text}` : action.text;
          modelContextRef.current = null;
          // Wake the agent directly, matching other MCP Apps hosts. If the
          // send fails, fall back to the composer so the prompt is not lost.
          void conversation.sendMessage
            .invoke({ conversation_id: conversationId, input: text })
            .catch((error: unknown) => {
              console.error('[McpAppView] Failed to wake the agent; pre-filling the composer instead:', error);
              requestConversationSendBoxPrefill(conversationId, text);
            });
          return;
        }
        case 'open_link':
          void openExternalUrl(action.url).catch((error) => {
            console.error('[McpAppView] Failed to open link:', error);
          });
          return;
        case 'resize':
          setHeight(clampMcpAppHeight(action.height));
          return;
        case 'set_display_mode':
          setDisplayMode(action.mode === 'fullscreen' ? 'fullscreen' : 'inline');
          return;
        case 'update_model_context':
          modelContextRef.current = { text: action.text, structured: action.structured };
          return;
      }
    },
    [conversationId]
  );

  // Bridge view JSON-RPC to AionCore.
  useEffect(() => {
    if (state.status !== 'ready') return;
    toolResultSentRef.current = false;
    const view = { viewId: state.viewId, token: state.token };

    const handleMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const request = parseMcpAppMessage(event.data);
      if (!request) return;

      const reply = (payload: Record<string, unknown>) => {
        frame.contentWindow?.postMessage(payload, '*');
      };

      void (async () => {
        try {
          let response = await mcpAppsService.rpc.invoke({
            view_id: view.viewId,
            token: view.token,
            hostContext,
            request,
          });
          // A mutating tool call pauses on an explicit user decision; the
          // host replays it with `confirmed: true` once approved.
          if (response.error?.code === MCP_APP_ERROR_CODES.confirmationRequired && !isMcpAppNotification(request)) {
            const toolName =
              typeof (request.params as { name?: unknown } | undefined)?.name === 'string'
                ? (request.params as { name: string }).name
                : request.method;
            const approved = await confirmToolCall(toolName);
            if (!approved) {
              reply(buildMcpAppErrorReply(request.id, t('acp.mcpApp.toolCallDenied'), MCP_APP_ERROR_CODES.userDenied));
              return;
            }
            response = await mcpAppsService.rpc.invoke({
              view_id: view.viewId,
              token: view.token,
              hostContext,
              confirmed: true,
              request,
            });
          }
          if (!isMcpAppNotification(request)) {
            reply(buildMcpAppReply(response));
          }
          // The view handshake is complete; hand it the tool result it
          // renders from (once per view — reloads re-run this effect).
          if (request.method === 'ui/notifications/initialized' && toolResult && !toolResultSentRef.current) {
            toolResultSentRef.current = true;
            frame.contentWindow?.postMessage(
              { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: toolResult },
              '*'
            );
          }
          if (response.action) {
            executeAction(response.action);
          }
        } catch (error) {
          console.error('[McpAppView] View RPC failed:', request.method, error);
          if (!isMcpAppNotification(request)) {
            reply(buildMcpAppErrorReply(request.id, error instanceof Error ? error.message : String(error)));
          }
        }
      })();
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [state, hostContext, executeAction, confirmToolCall, t, toolResult]);

  // Forward MCP server notifications (catalog/resource changes, log
  // messages) to this view. The view decides what to invalidate; the host
  // only relays notifications from the view's own server.
  const serverId = state.status === 'ready' ? state.serverId : null;
  useEffect(() => {
    if (!serverId) return;
    return mcpAppsService.serverEvent.on((event) => {
      if (event.server_id !== serverId) return;
      iframeRef.current?.contentWindow?.postMessage(
        {
          jsonrpc: '2.0',
          method: event.method,
          ...(event.params !== undefined ? { params: event.params } : {}),
        },
        '*'
      );
    });
  }, [serverId]);

  const title = app.title || app.toolName;
  const fullscreen = displayMode === 'fullscreen';

  return (
    <div
      className={fullscreen ? 'fixed inset-0 z-50 flex flex-col bg-1' : 'mt-3 overflow-hidden rounded border bg-1'}
      data-testid='mcp-app-view'
      data-display-mode={displayMode}
    >
      <div className='flex items-center justify-between gap-2 border-b px-3 py-2'>
        <span className='truncate text-sm font-medium text-t-primary'>{title}</span>
        <div className='flex items-center gap-1'>
          <Button type='text' size='mini' onClick={() => setDisplayMode(fullscreen ? 'inline' : 'fullscreen')}>
            {fullscreen ? t('acp.mcpApp.hide') : t('acp.mcpApp.open')}
          </Button>
          {onClose && (
            <Button
              type='text'
              size='mini'
              aria-label={t('acp.mcpApp.close')}
              icon={<Close theme='outline' size='14' />}
              onClick={onClose}
            />
          )}
        </div>
      </div>
      {state.status === 'opening' && (
        <div className='flex items-center justify-center gap-2 px-3 py-6 text-sm text-t-secondary'>
          <Spin size={16} />
          <span>{t('acp.mcpApp.loading')}</span>
        </div>
      )}
      {state.status === 'error' && (
        <div className='p-3'>
          <Alert
            type='error'
            content={
              state.kind === 'not_found' ? t('acp.mcpApp.not_found') : t('acp.mcpApp.error', { error: state.message })
            }
            action={
              <Button
                type='text'
                size='mini'
                icon={<Refresh theme='outline' size='14' />}
                onClick={() => setAttempt((value) => value + 1)}
              >
                {t('acp.mcpApp.retry')}
              </Button>
            }
          />
        </div>
      )}
      {state.status === 'ready' && (
        <iframe
          ref={iframeRef}
          title={title}
          sandbox='allow-scripts'
          referrerPolicy='no-referrer'
          srcDoc={state.srcDoc}
          className={fullscreen ? 'block w-full flex-1 border-0' : 'block w-full border-0'}
          style={fullscreen ? undefined : { height }}
        />
      )}
      <Modal
        visible={confirmation !== null}
        title={t('acp.mcpApp.confirmToolCall')}
        okText={t('acp.mcpApp.confirm')}
        cancelText={t('acp.mcpApp.deny')}
        onOk={() => resolveConfirmation(true)}
        onCancel={() => resolveConfirmation(false)}
      >
        <p>{t('acp.mcpApp.confirmToolCallDesc', { tool: confirmation?.toolName ?? '' })}</p>
      </Modal>
    </div>
  );
};

export default McpAppView;
