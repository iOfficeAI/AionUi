/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure helpers for the MCP App iframe host.
 *
 * Everything here is framework-free so the security-relevant logic (message
 * validation, sandbox policy, catalog matching) can be unit-tested without a
 * DOM.
 */

import type { AcpMcpAppRef } from '@/common/types/platform/acpTypes';
import type {
  McpAppDescriptor,
  McpAppHostContext,
  McpAppsRpcRequest,
  McpAppsRpcResponse,
} from '@/common/types/mcp/mcpApps';

export const MCP_APP_JSONRPC_VERSION = '2.0';

/** JSON-RPC error codes mirrored from AionCore's `view_rpc` module. */
export const MCP_APP_ERROR_CODES = {
  methodNotFound: -32601,
  internalError: -32603,
  /** The tool mutates data; replay with `confirmed: true` once approved. */
  confirmationRequired: -32003,
  /** Host-specific: the user denied a mutating tool call. */
  userDenied: -32004,
} as const;

/** Minimum / maximum iframe height accepted from `ui/notifications/size-changed`. */
export const MCP_APP_MIN_HEIGHT = 80;
export const MCP_APP_MAX_HEIGHT = 4000;
export const MCP_APP_DEFAULT_HEIGHT = 360;

/** Domains an app declared in `_meta.ui.csp` (MCP Apps extension). */
export type McpAppCspDomains = {
  /** Origins the view may reach with `fetch`/XHR (`connect-src`). */
  connectDomains: string[];
  /** Origins allowed to serve scripts, styles, images, fonts, and media. */
  resourceDomains: string[];
};

const EMPTY_CSP: McpAppCspDomains = { connectDomains: [], resourceDomains: [] };

/**
 * Validate one declared CSP source.
 *
 * Only bare `https` origins are allowed (an `https://*.example.com` subdomain
 * wildcard keeps its `*.` prefix). Credentials, paths, local hosts, and IP
 * literals are rejected so an app cannot reach the local network.
 */
const normalizeCspSource = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const wildcard = trimmed.startsWith('https://*.');
  const candidate = wildcard ? `https://${trimmed.slice('https://*.'.length)}` : trimmed;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.pathname !== '/' || url.search || url.hash) return null;

  const host = url.hostname;
  if (host === 'localhost' || !host.includes('.')) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[')) return null;

  return wildcard ? `https://*.${host}` : `https://${host}`;
};

/**
 * Normalize `_meta.ui.csp` into validated origin lists.
 *
 * Unknown shapes and invalid entries are dropped rather than rejecting the
 * whole policy, so one bad domain cannot lock the app out.
 */
export const normalizeMcpAppCsp = (raw: unknown): McpAppCspDomains => {
  const csp = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = (value: unknown): string[] =>
    Array.isArray(value)
      ? [...new Set(value.map(normalizeCspSource).filter((source): source is string => source !== null))]
      : [];
  return {
    connectDomains: list(csp.connectDomains),
    resourceDomains: list(csp.resourceDomains),
  };
};

/** Build the CSP for the hosted view. */
const buildMcpAppCsp = (csp: McpAppCspDomains): string => {
  const resources = csp.resourceDomains.join(' ');
  const withResources = (directive: string) => (resources ? `${directive} ${resources}` : directive);
  return [
    "default-src 'none'",
    withResources("script-src 'unsafe-inline'"),
    withResources("style-src 'unsafe-inline'"),
    withResources('img-src data: blob:'),
    withResources('font-src data:'),
    withResources('media-src data: blob:'),
    csp.connectDomains.length ? `connect-src ${csp.connectDomains.join(' ')}` : "connect-src 'none'",
  ].join('; ');
};

/** Normalized host-side references to one MCP App. */
export type McpAppReference = {
  serverName?: string;
  toolName: string;
  resourceUri?: string;
  title?: string;
  /** Raw ACP `_meta` object carried by the binding (tool result lives here). */
  meta?: Record<string, unknown>;
};

/**
 * Parameters of the host→view `ui/notifications/tool-result` notification.
 *
 * Views wait for this notification after `ui/initialize`; without it a data
 * driven app stays on its loading screen.
 */
export type McpAppToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: unknown;
};

/** Read the adapter's tool response from `_meta` (camel live, snake persisted). */
const readClaudeToolResponse = (meta: Record<string, unknown> | undefined): unknown => {
  if (!meta) return undefined;
  const claude = meta.claudeCode ?? meta.claude_code;
  if (!claude || typeof claude !== 'object' || Array.isArray(claude)) return undefined;
  const record = claude as Record<string, unknown>;
  return record.toolResponse ?? record.tool_response;
};

/**
 * Build the `ui/notifications/tool-result` payload from the ACP binding.
 *
 * The adapter forwards the MCP tool result as `_meta.claudeCode.toolResponse`
 * (snake_cased by the relay for persisted content) — either a JSON string or
 * already-parsed JSON. Live streams replay the binding on the final update
 * without the payload, so `rawOutput` serves as the fallback.
 */
export const buildMcpAppToolResult = (meta?: Record<string, unknown>, rawOutput?: unknown): McpAppToolResult | null => {
  const fromMeta = readClaudeToolResponse(meta);
  const raw = fromMeta === undefined || fromMeta === null ? rawOutput : fromMeta;
  if (raw === undefined || raw === null) return null;

  if (typeof raw === 'string') {
    let structured: unknown;
    try {
      structured = JSON.parse(raw);
    } catch {
      structured = undefined;
    }
    return {
      content: [{ type: 'text', text: raw }],
      ...(structured !== undefined && structured !== null && typeof structured === 'object'
        ? { structuredContent: structured }
        : {}),
    };
  }

  let text: string;
  try {
    text = JSON.stringify(raw);
  } catch {
    return null;
  }
  return {
    content: [{ type: 'text', text }],
    ...(typeof raw === 'object' ? { structuredContent: raw } : {}),
  };
};

/**
 * Normalize the `ui` field of an ACP tool-call update.
 *
 * Accepts both wire spellings: live frames keep camelCase (`resourceUri`,
 * `serverName`), persisted content is snake_cased by the relay
 * (`resource_uri`, `server_name`).
 */
export const resolveAcpMcpAppRef = (ui: AcpMcpAppRef | null | undefined): McpAppReference | null => {
  if (!ui || typeof ui !== 'object') return null;
  const toolName = typeof ui.tool_name === 'string' ? ui.tool_name.trim() : '';
  if (!toolName) return null;
  const resourceUri = typeof ui.resourceUri === 'string' ? ui.resourceUri : ui.resource_uri;
  return {
    serverName: typeof ui.server_name === 'string' ? ui.server_name : ui.serverName,
    toolName,
    resourceUri: typeof resourceUri === 'string' && resourceUri.startsWith('ui://') ? resourceUri : undefined,
    title: typeof ui.title === 'string' ? ui.title : undefined,
    ...(ui.meta && typeof ui.meta === 'object' ? { meta: ui.meta } : {}),
  };
};

/**
 * Resolve a tool-call reference to its catalog descriptor.
 *
 * The tool name is the primary key; the resource URI is only a tie-breaker
 * for servers that expose the same tool name for several apps.
 */
export const findMcpAppInCatalog = (
  catalog: McpAppDescriptor[],
  ref: McpAppReference
): McpAppDescriptor | undefined => {
  const matches = catalog.filter((app) => app.tool_name === ref.toolName);
  if (matches.length === 0) return undefined;
  if (ref.serverName) {
    const scoped = matches.find((app) => app.server_name === ref.serverName);
    if (scoped) return scoped;
  }
  if (ref.resourceUri) {
    const byUri = matches.find((app) => app.resourceUri === ref.resourceUri);
    if (byUri) return byUri;
  }
  return matches[0];
};

/**
 * Parse a `postMessage` payload from the view into a JSON-RPC request.
 *
 * Returns `null` for anything that is not a request/notification — including
 * responses, malformed payloads, and non-string methods — so the host never
 * forwards junk upstream.
 */
export const parseMcpAppMessage = (data: unknown): McpAppsRpcRequest | null => {
  let message = data;
  if (typeof message === 'string') {
    try {
      message = JSON.parse(message);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const candidate = message as Record<string, unknown>;
  if (candidate.jsonrpc !== undefined && candidate.jsonrpc !== MCP_APP_JSONRPC_VERSION) return null;
  if (typeof candidate.method !== 'string' || candidate.method.length === 0) return null;
  const id = candidate.id;
  if (id !== undefined && id !== null && typeof id !== 'string' && typeof id !== 'number') return null;
  return {
    jsonrpc: MCP_APP_JSONRPC_VERSION,
    ...(id !== undefined ? { id: id as number | string | null } : {}),
    method: candidate.method,
    params: candidate.params,
  };
};

/** JSON-RPC notifications (no `id`) must not receive a response. */
export const isMcpAppNotification = (request: McpAppsRpcRequest): boolean =>
  request.id === undefined || request.id === null;

/**
 * Build the JSON-RPC reply posted back into the view.
 *
 * The `action` field is host-only and is stripped: the view speaks plain
 * JSON-RPC 2.0.
 */
export const buildMcpAppReply = (response: McpAppsRpcResponse): Record<string, unknown> => {
  const reply: Record<string, unknown> = {
    jsonrpc: MCP_APP_JSONRPC_VERSION,
    id: response.id ?? null,
  };
  if (response.error) {
    reply.error =
      response.error.data === undefined
        ? { code: response.error.code, message: response.error.message }
        : { code: response.error.code, message: response.error.message, data: response.error.data };
  } else {
    reply.result = response.result ?? {};
  }
  return reply;
};

/** Build a JSON-RPC error reply for a request the host could not dispatch. */
export const buildMcpAppErrorReply = (
  id: unknown,
  message: string,
  code: number = MCP_APP_ERROR_CODES.internalError
): Record<string, unknown> => ({
  jsonrpc: MCP_APP_JSONRPC_VERSION,
  id: typeof id === 'string' || typeof id === 'number' ? id : null,
  error: { code, message },
});

/** Clamp a view-requested height into the host's supported range. */
export const clampMcpAppHeight = (height: unknown): number => {
  if (typeof height !== 'number' || !Number.isFinite(height)) return MCP_APP_DEFAULT_HEIGHT;
  return Math.min(Math.max(Math.round(height), MCP_APP_MIN_HEIGHT), MCP_APP_MAX_HEIGHT);
};

/**
 * Wrap the app HTML for `srcdoc`.
 *
 * The CSP `<meta>` and a bootstrap script carrying the per-view nonce are
 * injected before any app content so they apply to every inline script.
 *
 * The iframe is `sandbox="allow-scripts"`, which gives the document a
 * dedicated opaque origin (no same-origin access to the host); the nonce is
 * informational (telemetry/debugging). The security boundary is the sandbox
 * attribute, this policy, and source-checked `postMessage` on the host side.
 * `_meta.ui.csp` domains extend the policy for apps that declare them.
 */
export const buildMcpAppSrcDoc = (html: string, nonce: string, csp?: McpAppCspDomains): string => {
  const bootstrap =
    `<meta http-equiv="Content-Security-Policy" content="${buildMcpAppCsp(csp ?? EMPTY_CSP)}">` +
    `<script>window.__AIONUI_MCP_APP__=Object.freeze({"nonce":${JSON.stringify(nonce)}});</script>`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0]?.trim() ?? '';
  const rest = html.slice(doctype.length);
  const headMatch = /<head[^>]*>/i.exec(rest);
  if (headMatch) {
    const offset = headMatch.index + headMatch[0].length;
    return `${doctype}${rest.slice(0, offset)}${bootstrap}${rest.slice(offset)}`;
  }
  return `${doctype}${bootstrap}${rest}`;
};

/** Create a random per-view nonce (crypto when available, Math.random fallback). */
export const createMcpAppNonce = (): string => {
  const cryptoRef = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return cryptoRef.randomUUID();
  }
  return `mcp-app-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

/** Build the host context echoed to the view on `ui/initialize`. */
export const buildMcpAppHostContext = (params: {
  theme: 'light' | 'dark';
  locale?: string;
  displayMode?: 'inline' | 'fullscreen';
  width?: number;
  height?: number;
}): McpAppHostContext => ({
  theme: params.theme,
  displayMode: params.displayMode ?? 'inline',
  ...(params.locale ? { locale: params.locale } : {}),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  containerDimensions:
    params.width !== undefined || params.height !== undefined
      ? {
          ...(params.width !== undefined ? { width: params.width } : {}),
          ...(params.height !== undefined ? { height: params.height } : {}),
        }
      : undefined,
});
