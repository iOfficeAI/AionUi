/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * MCP Apps host DTOs — wire contract with AionCore `/api/mcp/apps/*`.
 *
 * The backend owns the MCP connection and all validation; the renderer only
 * renders `ui://` resources in a sandboxed iframe and bridges view JSON-RPC.
 */

/** A tool that renders an MCP App view (`tools/list` entries with `_meta.ui`). */
export type McpAppDescriptor = {
  server_id: string;
  server_name: string;
  tool_name: string;
  title?: string;
  description?: string;
  /** `ui://` resource rendered by the app. */
  resourceUri: string;
  prefersBorder?: boolean;
  /** Host allowlist for `ui/open-link`, when the app declares one. */
  domain?: string;
};

/** Host context echoed to the view (`ui/initialize` result). */
export type McpAppHostContext = {
  theme?: 'light' | 'dark';
  displayMode?: 'inline' | 'fullscreen';
  locale?: string;
  timezone?: string;
  containerDimensions?: { width?: number; height?: number };
};

/** Request body for `POST /api/mcp/apps/view`. */
export type OpenMcpAppViewRequest = {
  server_id: string;
  tool_name?: string;
  resourceUri?: string;
  conversation_id?: string;
  hostContext?: McpAppHostContext;
};

/** Response body for `POST /api/mcp/apps/view`. */
export type OpenMcpAppViewResponse = {
  view_id: string;
  /** Short-lived token bound to this view; required on every view RPC. */
  token: string;
  server_id: string;
  server_name: string;
  tool_name: string;
  resourceUri: string;
  mimeType: string;
};

/** A JSON-RPC request sent by the view. */
export type McpAppsRpcRequest = {
  jsonrpc?: string;
  /** Absent for notifications. */
  id?: number | string | null;
  method: string;
  params?: unknown;
};

/** Request body for `POST /api/mcp/apps/rpc`. */
export type McpAppsRpcEnvelope = {
  view_id: string;
  token: string;
  hostContext?: McpAppHostContext;
  /** Set when replaying a mutating `tools/call` after user approval. */
  confirmed?: boolean;
  request: McpAppsRpcRequest;
};

export type McpAppsRpcError = {
  code: number;
  message: string;
  data?: unknown;
};

/** Side effects the renderer executes on behalf of a view. */
export type McpAppUiAction =
  | { type: 'send_message'; text: string }
  | { type: 'open_link'; url: string }
  | { type: 'resize'; height: number }
  | { type: 'set_display_mode'; mode: 'inline' | 'fullscreen' | 'pip' }
  | { type: 'update_model_context'; text?: string; structured?: unknown };

/** Response body for `POST /api/mcp/apps/rpc`. */
export type McpAppsRpcResponse = {
  jsonrpc: string;
  id: unknown;
  result?: unknown;
  error?: McpAppsRpcError;
  /** Side effect for the renderer; absent when the method has none. */
  action?: McpAppUiAction;
};

/** Response body for `GET /api/mcp/apps/resource`. */
export type McpAppResourceResponse = {
  server_id: string;
  uri: string;
  mimeType: string;
  text: string;
  meta?: Record<string, unknown>;
};

/** Normalized kind of a server notification (see `mcp.app` WS event). */
export type McpAppServerEventType =
  | 'tools_list_changed'
  | 'resources_list_changed'
  | 'resource_updated'
  | 'message'
  | 'other';

/**
 * `mcp.app` WebSocket event: an MCP server notification relayed by AionCore.
 *
 * `user_id` scopes delivery to the owning user's connections. The renderer
 * forwards the raw notification (`method` + `params`) to an open view for the
 * same server, letting the app invalidate caches and re-read resources.
 */
export type McpAppServerEvent = {
  user_id: string;
  server_id: string;
  server_name: string;
  type: McpAppServerEventType;
  method: string;
  params?: unknown;
  received_at: number;
};
