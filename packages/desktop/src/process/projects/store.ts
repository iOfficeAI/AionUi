import { app, safeStorage } from 'electron';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProjectAccount, ProjectConfig, SaveProjectAccount } from '@/common/projects/types';

export const id = z.string().trim().min(1);
export const provider = z.enum(['claude', 'codex', 'gemini', 'grok']);
const project = z.object({
  id,
  name: id,
  icon: z.string(),
  pinned: z.boolean(),
  repoPath: z.string().refine(isAbsolute),
  instructions: z.string(),
  coordinatorModel: z.string(),
  threadModel: id,
  autoContinueOnReset: z.boolean(),
  accountIds: z.array(id),
});
const identity = z.object({ id, label: id, provider });
const account = identity.extend({
  status: z.enum(['ready', 'rate_limited', 'error']),
  usagePercent: z.number().optional(),
  resetAt: z.string().datetime().optional(),
  ciphertext: id,
});
const schema = z.object({ projects: z.array(project), accounts: z.array(account) });
type State = { projects: ProjectConfig[]; accounts: (ProjectAccount & { ciphertext: string })[] };

function requireVault() {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
    throw new Error('Keyring unavailable');
}
function metadata({ ciphertext: _ciphertext, ...value }: State['accounts'][number]) {
  return value;
}

/** Synchronous read-modify-rename keeps concurrent IPC updates serialized. */
export class ProjectStore {
  private readonly file = join(app.getPath('userData'), 'projects.json');
  private read(): State {
    return existsSync(this.file)
      ? (schema.parse(JSON.parse(readFileSync(this.file, 'utf8'))) as State)
      : { projects: [], accounts: [] };
  }
  private write(state: State) {
    const temp = this.file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    renameSync(temp, this.file);
  }
  projects() {
    return this.read().projects;
  }
  save(input: ProjectConfig) {
    const value = project.parse(input) as ProjectConfig;
    const state = this.read();
    state.projects = state.projects.filter((p) => p.id !== value.id).concat(value);
    this.write(state);
    return value;
  }
  delete(key: string) {
    const state = this.read();
    const found = state.projects.some((p) => p.id === key);
    if (found) {
      state.projects = state.projects.filter((p) => p.id !== key);
      this.write(state);
    }
    return found;
  }
  accounts() {
    return this.read().accounts.map(metadata);
  }
  saveAccount(input: SaveProjectAccount, projectId?: string) {
    const { secret, ...value } = identity.extend({ secret: id.optional() }).parse(input);
    const state = this.read();
    const old = state.accounts.find((a) => a.id === value.id);
    if (old && old.provider !== value.provider) throw new Error('Account provider mismatch');
    if (!old && !secret) throw new Error('Missing credential');
    if (secret) requireVault();
    const next: State['accounts'][number] = secret
      ? {
          ...(value as SaveProjectAccount),
          status: 'ready',
          ciphertext: safeStorage.encryptString(secret).toString('base64'),
        }
      : { ...old!, label: value.label! };
    if (projectId) {
      const p = state.projects.find((p) => p.id === projectId);
      if (!p) throw new Error('Missing project');
      if (!p.accountIds.includes(next.id)) p.accountIds.push(next.id);
    }
    state.accounts = state.accounts.filter((a) => a.id !== next.id).concat(next);
    this.write(state);
    return metadata(next);
  }
  credential(key: string) {
    const item = this.read().accounts.find((a) => a.id === key);
    if (!item) throw new Error('Unknown account');
    requireVault();
    return {
      account: metadata(item),
      secret: safeStorage.decryptString(Buffer.from(item.ciphertext, 'base64')),
      version: item.ciphertext,
    };
  }
  status(key: string, version: string, status: ProjectAccount['status'], resetAt?: string) {
    const state = this.read();
    const item = state.accounts.find((a) => a.id === key);
    if (!item || item.ciphertext !== version) return;
    Object.assign(item, { status, resetAt, usagePercent: status === 'rate_limited' ? 100 : undefined });
    this.write(state);
    return metadata(item);
  }
}

const endpoints = {
  claude: 'https://api.anthropic.com/v1/models',
  codex: 'https://api.openai.com/v1/models',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  grok: 'https://api.x.ai/v1/models',
};

/** Probe API keys without exposing them in URLs or IPC responses. */
export async function testAccount(store: ProjectStore, key: string) {
  const { account, secret, version } = store.credential(key);
  const headers: Record<string, string> =
    account.provider === 'claude'
      ? { 'x-api-key': secret, 'anthropic-version': '2023-06-01' }
      : account.provider === 'gemini'
        ? { 'x-goog-api-key': secret }
        : { Authorization: 'Bearer ' + secret };
  const response = await fetch(endpoints[account.provider], {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  }).catch((): undefined => undefined);
  if (response?.status === 429) {
    const retry = response.headers.get('retry-after');
    const delay = retry && Number(retry) > 0 ? Number(retry) * 1000 : 60000;
    return store.status(key, version, 'rate_limited', new Date(Date.now() + delay).toISOString());
  }
  return store.status(key, version, response?.ok ? 'ready' : 'error');
}
