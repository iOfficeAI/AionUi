import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { ProjectConfig, ProjectThread, StartProjectThread } from '@/common/projects/types';
import type { ProjectStore } from './store';
import { id, provider } from './store';
import { runNative, type Update } from './native';

const request = z.object({
  projectId: id,
  title: id,
  goal: id.optional(),
  provider: provider.optional(),
  accountId: id.optional(),
});
const git = promisify(execFile);
async function changes(cwd: string) {
  try {
    return (
      (
        await git('git', ['diff', '--no-ext-diff', '--no-textconv', '--stat', 'HEAD', '--'], { cwd, timeout: 5000 })
      ).stdout.slice(-1500) || 'No tracked changes'
    );
  } catch {
    return 'Diff unavailable';
  }
}

function resetTime(message: string) {
  const stamp = message.match(/reset(?:_?at)?["': =]+(\d{4}-\d\d-\d\dT[\d:.]+Z)/i)?.[1];
  const seconds = Number(message.match(/retry[-_ ]?after["': =]+(\d+)/i)?.[1]);
  const reset = stamp ? Date.parse(stamp) : Date.now() + seconds * 1000;
  return Number.isFinite(reset) && reset > Date.now() ? reset : Date.now() + 60000;
}

/** Owns one abort controller per logical thread, including all retries. */
export class ProjectRunner {
  private threads = new Map<string, ProjectThread>();
  private active = new Map<string, AbortController>();
  constructor(
    private store: ProjectStore,
    private emit: (thread: ProjectThread) => void
  ) {}
  list(projectId?: string) {
    return [...this.threads.values()].filter((t) => !projectId || t.projectId === projectId);
  }
  stop(key: string) {
    const controller = this.active.get(key);
    if (!controller) return false;
    controller.abort();
    return true;
  }
  delete(projectId: string) {
    for (const t of this.list(projectId)) {
      this.stop(t.id);
      this.threads.delete(t.id);
    }
    return this.store.delete(projectId);
  }
  start(input: StartProjectThread) {
    const params = request.parse(input) as StartProjectThread;
    const project = this.store.projects().find((p) => p.id === params.projectId);
    if (!project) throw new Error('Missing project');
    const accounts = this.store.accounts();
    const selected = params.accountId ?? project.accountIds[0];
    if (selected && !project.accountIds.includes(selected)) throw new Error('Unlinked account');
    const backend = params.provider ?? accounts.find((a) => a.id === selected)?.provider;
    if (!backend || backend === 'grok') throw new Error('Missing ACP provider');
    const linked = project.accountIds.filter((key) => accounts.some((a) => a.id === key && a.provider === backend));
    if ((params.accountId && !linked.includes(params.accountId)) || (project.accountIds.length && !linked.length))
      throw new Error('Account mismatch');
    if (params.accountId) linked.unshift(...linked.splice(linked.indexOf(params.accountId), 1));
    const thread: ProjectThread = {
      id: randomUUID(),
      projectId: project.id,
      title: params.title,
      conversationId: '',
      provider: backend,
      model: project.threadModel,
      status: 'running',
      startedAt: new Date().toISOString(),
      artifacts: [],
    };
    const controller = new AbortController();
    this.active.set(thread.id, controller);
    this.threads.set(thread.id, thread);
    const update = (patch: Update) => {
      if (!this.threads.has(thread.id)) return;
      Object.assign(thread, patch);
      this.emit({ ...thread });
    };
    void this.execute(project, thread, params.goal ?? params.title, linked, controller.signal, update)
      .catch(() => update({ status: 'failed' }))
      .finally(() => this.active.delete(thread.id));
    return { ...thread };
  }
  private async execute(
    project: ProjectConfig,
    thread: ProjectThread,
    goal: string,
    linked: string[],
    signal: AbortSignal,
    update: (value: Update) => void
  ) {
    let retry = false;
    let resumeAt = 0;
    while (!signal.aborted) {
      const accounts = this.store.accounts();
      const candidates = linked
        .map((key) => accounts.find((a) => a.id === key && a.provider === thread.provider))
        .filter((a) => !!a);
      const ready = candidates.find(
        (a) => a.status === 'ready' || (a.status === 'rate_limited' && Date.parse(a.resetAt ?? '') <= Date.now())
      );
      if (linked.length && !ready) {
        resumeAt = Math.min(
          ...candidates.filter((a) => a.status === 'rate_limited' && a.resetAt).map((a) => Date.parse(a.resetAt!))
        );
        if (!Number.isFinite(resumeAt)) throw new Error('No ready account');
      }
      if (!ready && (linked.length || resumeAt > Date.now())) {
        update({ status: 'rate_limited' });
        if (!project.autoContinueOnReset) return;
        await delay(Math.min(resumeAt - Date.now(), 2147483647), undefined, { signal });
        continue;
      }
      const auth = ready ? this.store.credential(ready.id) : undefined;
      if (auth?.account.status === 'rate_limited') this.store.status(auth.account.id, auth.version, 'ready');
      const handoff = retry
        ? 'Continue the original goal. Review existing work before editing.\n' +
          (await changes(project.repoPath)) +
          '\n' +
          (thread.lastOutput ?? '').slice(-800)
        : '';
      signal.throwIfAborted();
      update({ status: 'running', conversationId: '', model: project.threadModel });
      try {
        await runNative({
          project,
          thread,
          signal,
          secret: auth?.secret,
          input: [project.instructions, goal, handoff].filter(Boolean).join('\n\n'),
          update: (patch) => {
            if (signal.aborted) return;
            if (auth && patch.lastOutput) patch.lastOutput = patch.lastOutput.replaceAll(auth.secret, '[redacted]');
            update(patch);
          },
        });
        signal.throwIfAborted();
        update({ status: 'done' });
        return;
      } catch (error) {
        signal.throwIfAborted();
        const message = String(error);
        if (!/\b429\b|rate[-_ ]?limit|usage[-_ ]?limit|quota exceeded|too many requests/i.test(message)) throw error;
        resumeAt = resetTime(message);
        if (auth) this.store.status(auth.account.id, auth.version, 'rate_limited', new Date(resumeAt).toISOString());
        update({ status: 'rate_limited' });
        if (!project.autoContinueOnReset) return;
        retry = true;
      }
    }
    signal.throwIfAborted();
  }
}
