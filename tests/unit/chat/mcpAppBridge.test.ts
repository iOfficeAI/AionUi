/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildMcpAppErrorReply,
  buildMcpAppHostContext,
  buildMcpAppReply,
  buildMcpAppSrcDoc,
  buildMcpAppToolResult,
  clampMcpAppHeight,
  findMcpAppInCatalog,
  isMcpAppNotification,
  MCP_APP_DEFAULT_HEIGHT,
  MCP_APP_ERROR_CODES,
  MCP_APP_MAX_HEIGHT,
  MCP_APP_MIN_HEIGHT,
  normalizeMcpAppCsp,
  parseMcpAppMessage,
  resolveAcpMcpAppRef,
} from '@/renderer/components/mcp/mcpAppBridge';
import type { McpAppDescriptor } from '@/common/types/mcp/mcpApps';

const descriptor = (overrides: Partial<McpAppDescriptor> = {}): McpAppDescriptor => ({
  server_id: 'mcp_1',
  server_name: 'demo',
  tool_name: 'render_demo',
  resourceUri: 'ui://demo/app.html',
  ...overrides,
});

describe('resolveAcpMcpAppRef', () => {
  it('accepts the live camelCase frame', () => {
    expect(
      resolveAcpMcpAppRef({
        server_name: 'demo',
        tool_name: 'render_demo',
        resourceUri: 'ui://demo/app.html',
        title: 'Demo',
      })
    ).toEqual({
      serverName: 'demo',
      toolName: 'render_demo',
      resourceUri: 'ui://demo/app.html',
      title: 'Demo',
    });
  });

  it('accepts persisted snake_case content', () => {
    expect(
      resolveAcpMcpAppRef({
        server_name: 'demo',
        tool_name: 'render_demo',
        resource_uri: 'ui://demo/app.html',
      })
    ).toMatchObject({ resourceUri: 'ui://demo/app.html' });
  });

  it('carries the raw meta through for the tool-result handshake', () => {
    expect(
      resolveAcpMcpAppRef({
        server_name: 'demo',
        tool_name: 'render_demo',
        meta: { claudeCode: { toolResponse: '{}' } },
      })
    ).toMatchObject({ meta: { claudeCode: { toolResponse: '{}' } } });
  });

  it('accepts the defensive camelCase serverName', () => {
    expect(resolveAcpMcpAppRef({ serverName: 'demo', tool_name: 'render_demo' })).toMatchObject({
      serverName: 'demo',
    });
  });

  it('drops non-ui:// resource URIs', () => {
    expect(resolveAcpMcpAppRef({ tool_name: 'render_demo', resourceUri: 'https://evil.example/' })).toMatchObject({
      resourceUri: undefined,
    });
  });

  it('returns null without a tool name', () => {
    expect(resolveAcpMcpAppRef(null)).toBeNull();
    expect(resolveAcpMcpAppRef(undefined)).toBeNull();
    expect(resolveAcpMcpAppRef({ tool_name: '   ' })).toBeNull();
    expect(resolveAcpMcpAppRef({ tool_name: 42 } as never)).toBeNull();
  });
});

describe('findMcpAppInCatalog', () => {
  it('matches by tool name', () => {
    expect(findMcpAppInCatalog([descriptor()], { toolName: 'render_demo' })?.server_id).toBe('mcp_1');
  });

  it('prefers the server name when several servers expose the tool', () => {
    const catalog = [
      descriptor({ server_id: 'mcp_1', server_name: 'alpha' }),
      descriptor({ server_id: 'mcp_2', server_name: 'beta' }),
    ];
    expect(findMcpAppInCatalog(catalog, { serverName: 'beta', toolName: 'render_demo' })?.server_id).toBe('mcp_2');
  });

  it('uses the resource URI as a tie-breaker', () => {
    const catalog = [
      descriptor({ server_id: 'mcp_1', resourceUri: 'ui://a/one.html' }),
      descriptor({ server_id: 'mcp_2', resourceUri: 'ui://a/two.html' }),
    ];
    expect(findMcpAppInCatalog(catalog, { toolName: 'render_demo', resourceUri: 'ui://a/two.html' })?.server_id).toBe(
      'mcp_2'
    );
  });

  it('returns undefined when nothing matches', () => {
    expect(findMcpAppInCatalog([descriptor()], { toolName: 'other_tool' })).toBeUndefined();
    expect(findMcpAppInCatalog([], { toolName: 'render_demo' })).toBeUndefined();
  });
});

describe('parseMcpAppMessage', () => {
  it('parses an object request', () => {
    expect(parseMcpAppMessage({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { a: 1 } })).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/initialize',
      params: { a: 1 },
    });
  });

  it('parses a JSON string request', () => {
    expect(parseMcpAppMessage('{"jsonrpc":"2.0","id":"x","method":"ping"}')).toMatchObject({
      id: 'x',
      method: 'ping',
    });
  });

  it('keeps notifications id-less', () => {
    const request = parseMcpAppMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized' });
    expect(request).not.toBeNull();
    expect(isMcpAppNotification(request!)).toBe(true);
  });

  it('rejects malformed payloads', () => {
    expect(parseMcpAppMessage('not json')).toBeNull();
    expect(parseMcpAppMessage(null)).toBeNull();
    expect(parseMcpAppMessage([])).toBeNull();
    expect(parseMcpAppMessage({ jsonrpc: '1.0', id: 1, method: 'ping' })).toBeNull();
    expect(parseMcpAppMessage({ jsonrpc: '2.0', id: 1 })).toBeNull();
    expect(parseMcpAppMessage({ jsonrpc: '2.0', id: 1, method: '' })).toBeNull();
    expect(parseMcpAppMessage({ jsonrpc: '2.0', id: { nested: true }, method: 'ping' })).toBeNull();
  });
});

describe('buildMcpAppReply', () => {
  it('builds a result reply and strips the action', () => {
    const reply = buildMcpAppReply({
      jsonrpc: '2.0',
      id: 7,
      result: { protocolVersion: '2026-07-28' },
      action: { type: 'resize', height: 200 },
    });
    expect(reply).toEqual({ jsonrpc: '2.0', id: 7, result: { protocolVersion: '2026-07-28' } });
  });

  it('builds an error reply', () => {
    expect(buildMcpAppReply({ jsonrpc: '2.0', id: 7, error: { code: -32601, message: 'nope' } })).toEqual({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32601, message: 'nope' },
    });
  });

  it('builds a transport error reply with a null id when needed', () => {
    expect(buildMcpAppErrorReply(undefined, 'boom')).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: 'boom' },
    });
  });

  it('builds a reply with an explicit host error code', () => {
    expect(buildMcpAppErrorReply(1, 'denied', MCP_APP_ERROR_CODES.userDenied)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32004, message: 'denied' },
    });
  });
});

describe('clampMcpAppHeight', () => {
  it('clamps into the supported range', () => {
    expect(clampMcpAppHeight(10)).toBe(MCP_APP_MIN_HEIGHT);
    expect(clampMcpAppHeight(99999)).toBe(MCP_APP_MAX_HEIGHT);
    expect(clampMcpAppHeight(320.6)).toBe(321);
  });

  it('falls back to the default for invalid heights', () => {
    expect(clampMcpAppHeight(Number.NaN)).toBe(MCP_APP_DEFAULT_HEIGHT);
    expect(clampMcpAppHeight('300')).toBe(MCP_APP_DEFAULT_HEIGHT);
  });
});

describe('buildMcpAppSrcDoc', () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/;

  it('injects the CSP and nonce right after <head>', () => {
    const doc = buildMcpAppSrcDoc('<!doctype html><html><head><title>x</title></head><body>hi</body></html>', 'abc');
    expect(doc.startsWith('<!doctype html><html><head>')).toBe(true);
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<title>'));
    expect(doc).toContain('"nonce":"abc"');
    expect(doc.match(csp)?.[1]).toContain("connect-src 'none'");
  });

  it('prepends the bootstrap when the document has no <head>', () => {
    const doc = buildMcpAppSrcDoc('<!doctype html><body>hi</body>', 'abc');
    expect(doc.startsWith('<!doctype html><meta')).toBe(true);
    expect(doc.indexOf('__AIONUI_MCP_APP__')).toBeLessThan(doc.indexOf('<body>'));
  });
});

describe('buildMcpAppToolResult', () => {
  it('turns a JSON-string tool response into content plus structured content', () => {
    expect(
      buildMcpAppToolResult({ claudeCode: { toolResponse: '{"view":"dashboard","counts":{"topics":28}}' } })
    ).toEqual({
      content: [{ type: 'text', text: '{"view":"dashboard","counts":{"topics":28}}' }],
      structuredContent: { view: 'dashboard', counts: { topics: 28 } },
    });
  });

  it('accepts persisted snake_case meta and object responses', () => {
    expect(buildMcpAppToolResult({ claude_code: { tool_response: { ok: true } } })).toEqual({
      content: [{ type: 'text', text: '{"ok":true}' }],
      structuredContent: { ok: true },
    });
  });

  it('keeps non-JSON strings as text only', () => {
    expect(buildMcpAppToolResult({ claudeCode: { toolResponse: 'plain text' } })).toEqual({
      content: [{ type: 'text', text: 'plain text' }],
    });
  });

  it('returns null without a tool response', () => {
    expect(buildMcpAppToolResult(undefined)).toBeNull();
    expect(buildMcpAppToolResult({})).toBeNull();
    expect(buildMcpAppToolResult({ claudeCode: {} })).toBeNull();
  });

  it('falls back to the raw tool output when the live binding drops the payload', () => {
    expect(buildMcpAppToolResult(undefined, '{"view":"dashboard"}')).toEqual({
      content: [{ type: 'text', text: '{"view":"dashboard"}' }],
      structuredContent: { view: 'dashboard' },
    });
    expect(buildMcpAppToolResult({ claude_code: { tool_name: 'x' } }, { ok: true })).toEqual({
      content: [{ type: 'text', text: '{"ok":true}' }],
      structuredContent: { ok: true },
    });
  });
});

describe('buildMcpAppHostContext', () => {
  it('reports theme, display mode, locale and timezone', () => {
    const context = buildMcpAppHostContext({ theme: 'dark', locale: 'zh-CN' });
    expect(context.theme).toBe('dark');
    expect(context.displayMode).toBe('inline');
    expect(context.locale).toBe('zh-CN');
    expect(typeof context.timezone).toBe('string');
    expect(context.containerDimensions).toBeUndefined();
  });

  it('includes container dimensions when provided', () => {
    expect(buildMcpAppHostContext({ theme: 'light', width: 640, height: 480 }).containerDimensions).toEqual({
      width: 640,
      height: 480,
    });
  });

  it('echoes the requested display mode', () => {
    expect(buildMcpAppHostContext({ theme: 'light', displayMode: 'fullscreen' }).displayMode).toBe('fullscreen');
  });
});

describe('normalizeMcpAppCsp', () => {
  it('keeps https origins and subdomain wildcards', () => {
    expect(
      normalizeMcpAppCsp({
        connectDomains: ['https://api.example.com', 'https://*.cdn.example.com'],
        resourceDomains: ['https://cdn.example.com'],
      })
    ).toEqual({
      connectDomains: ['https://api.example.com', 'https://*.cdn.example.com'],
      resourceDomains: ['https://cdn.example.com'],
    });
  });

  it('drops unsafe or malformed sources', () => {
    expect(
      normalizeMcpAppCsp({
        connectDomains: [
          'http://insecure.example.com',
          'https://user:pass@example.com',
          'https://example.com/path',
          'https://localhost',
          'https://127.0.0.1',
          'https://[::1]',
          'not a url',
          42,
        ],
      })
    ).toEqual({ connectDomains: [], resourceDomains: [] });
  });

  it('treats missing or non-object input as empty', () => {
    expect(normalizeMcpAppCsp(undefined)).toEqual({ connectDomains: [], resourceDomains: [] });
    expect(normalizeMcpAppCsp('nope')).toEqual({ connectDomains: [], resourceDomains: [] });
  });
});

describe('buildMcpAppSrcDoc CSP', () => {
  it('defaults to a closed policy', () => {
    const doc = buildMcpAppSrcDoc('<html><head></head><body></body></html>', 'nonce');
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("script-src 'unsafe-inline'");
  });

  it('extends the policy with declared domains', () => {
    const doc = buildMcpAppSrcDoc('<html><head></head><body></body></html>', 'nonce', {
      connectDomains: ['https://api.example.com'],
      resourceDomains: ['https://cdn.example.com'],
    });
    expect(doc).toContain('connect-src https://api.example.com');
    expect(doc).toContain("script-src 'unsafe-inline' https://cdn.example.com");
    expect(doc).toContain('img-src data: blob: https://cdn.example.com');
  });
});
