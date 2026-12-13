import { randomUUID } from 'node:crypto';
import { bridge } from '@/common/platform/bridge';
import type { ProjectConfig, SaveProjectAccount, StartProjectThread } from '@/common/projects/types';
import { ProjectStore, testAccount, id } from './store';
import { ProjectRunner } from './runner';

/** Use the preload bridge's provider protocol, which requires a reply even on error. */
export function initProjectsBridge() {
  const store = new ProjectStore();
  const runner = new ProjectRunner(store, (t) => bridge.emit('projects:threads:changed', t));
  function register<T>(key: string, handler: (value: T) => unknown) {
    bridge.subscribe<T>('projects:' + key, async (value) => {
      try {
        return await handler(value);
      } catch {
        return { ok: false, error: 'PROJECT_REQUEST_FAILED' };
      }
    });
  }
  register('list', () => store.projects());
  register('save', (value: ProjectConfig) => store.save(value));
  register('delete', (value: { id: string }) => runner.delete(id.parse(value.id)));
  register('accounts:list', (value?: { projectId?: string }) => {
    const all = store.accounts();
    if (!value?.projectId) return all;
    const project = store.projects().find((p) => p.id === value.projectId);
    return all.filter((a) => project?.accountIds.includes(a.id));
  });
  register('accounts:save', (value: SaveProjectAccount | { projectId: string; account: SaveProjectAccount }) => {
    const account = 'account' in value ? value.account : value;
    return store.saveAccount(
      { ...account, id: account.id ?? randomUUID() },
      'projectId' in value ? id.parse(value.projectId) : undefined
    );
  });
  register('accounts:test', async (value: { id: string }) => {
    const account = await testAccount(store, id.parse(value.id));
    return { ...account, ok: account?.status === 'ready' };
  });
  register('threads:list', (value?: { projectId?: string }) => runner.list(value?.projectId));
  register('threads:start', (value: StartProjectThread) => runner.start(value));
  register('threads:stop', (value: { id: string }) => runner.stop(id.parse(value.id)));
}
