import { mcpService, type McpServerCatalogEnvelope } from '@/common/adapter/ipcBridge';
import type { IMcpServer, IMcpServerTransport, ISessionMcpServer, McpPolicyMode } from '@/common/config/storage';
import { getClientBusinessSetting } from '@/renderer/services/clientBusinessSettings';

type BackendMcpTransport = Exclude<IMcpServerTransport, { type: 'streamable_http' }>;

type BackendMcpPayload = {
  name: string;
  description?: string;
  transport: BackendMcpTransport;
  original_json: string;
  builtin?: boolean;
};

const isBuiltinServer = (server: IMcpServer) => server.builtin === true;

const normalizeServerName = (name: string) => name.trim().toLowerCase();

const getCatalogServerKey = (server: Pick<IMcpServer, 'id' | 'name' | 'builtin'>) => {
  const normalizedName = normalizeServerName(server.name);
  if (server.builtin === true) {
    return `builtin:${normalizedName || server.id}`;
  }
  return `user:${normalizedName || server.id}`;
};

const dedupeServers = (servers: IMcpServer[]) => {
  const seen = new Set<string>();
  const deduped: IMcpServer[] = [];

  for (const server of servers) {
    const key = getCatalogServerKey(server);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(server);
  }

  return deduped;
};

const normalizeTransportForBackend = (transport: IMcpServerTransport): BackendMcpTransport => {
  if (transport.type === 'streamable_http') {
    return {
      type: 'http',
      url: transport.url,
      headers: transport.headers,
    };
  }
  return transport;
};

export const toBackendMcpPayload = (
  server: Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>
): BackendMcpPayload => ({
  name: server.name,
  description: server.description,
  transport: normalizeTransportForBackend(server.transport),
  original_json: server.original_json || '{}',
  builtin: Boolean(server.builtin),
});

export const toSessionMcpServer = (server: Pick<IMcpServer, 'id' | 'name' | 'transport'>): ISessionMcpServer => ({
  id: server.id,
  name: server.name,
  transport: server.transport,
});

const parseMcpPolicyMode = (value: unknown): McpPolicyMode | undefined => {
  if (value === 'standard' || value === 'managed-only') {
    return value;
  }
  return undefined;
};

/**
 * Normalize `/api/mcp/servers` responses from both legacy array payloads and
 * policy-aware `{ servers, mcpPolicy }` envelopes.
 */
export const normalizeMcpCatalogResponse = (
  raw: IMcpServer[] | McpServerCatalogEnvelope | null | undefined
): { servers: IMcpServer[]; mcpPolicy?: McpPolicyMode } => {
  if (Array.isArray(raw)) {
    return { servers: raw };
  }
  if (raw && typeof raw === 'object') {
    const servers = Array.isArray(raw.servers) ? raw.servers : [];
    const mcpPolicy = parseMcpPolicyMode(raw.mcpPolicy ?? raw.mcp_policy);
    return { servers, mcpPolicy };
  }
  return { servers: [] };
};

export const isMcpServerReadOnly = (server: IMcpServer, mcpPolicy: McpPolicyMode = 'standard'): boolean =>
  mcpPolicy === 'managed-only' ||
  server.builtin === true ||
  server.managed === true ||
  server.builtin_readonly === true;

export const ensureBackendMcpCatalog = async (): Promise<{
  userServers: IMcpServer[];
  builtinServers: IMcpServer[];
  allServers: IMcpServer[];
  mcpPolicy: McpPolicyMode;
}> => {
  const localServers = ((await getClientBusinessSetting('mcp.config').catch((): IMcpServer[] => [])) ||
    []) as IMcpServer[];
  const builtinServers = dedupeServers(localServers.filter(isBuiltinServer));

  const rawCatalog = mcpService.listServersWithMeta
    ? await mcpService.listServersWithMeta.invoke()
    : await mcpService.listServers.invoke();
  const normalized = normalizeMcpCatalogResponse(rawCatalog);
  const userServers = dedupeServers(normalized.servers);

  let mcpPolicy: McpPolicyMode | undefined = normalized.mcpPolicy;
  if (!mcpPolicy && mcpService.getConfig) {
    try {
      const config = await mcpService.getConfig.invoke();
      mcpPolicy = parseMcpPolicyMode(config?.mcpPolicy ?? config?.mcp_policy);
    } catch {
      // Legacy backends without /api/config default to standard policy.
    }
  }

  const allServers = dedupeServers([...userServers, ...builtinServers]);

  return {
    userServers,
    builtinServers,
    allServers,
    mcpPolicy: mcpPolicy ?? 'standard',
  };
};
