import { describe, expect, it } from 'vitest';
import {
  INSTRUCTIONS_LIMIT,
  createProject,
  modelOptions,
  selectModel,
  setAutoContinue,
  submitAccount,
  togglePin,
} from '@renderer/components/projects/ProjectSettingsModal';
import type { Project, ProjectAccount, ProjectsApi } from '@renderer/components/projects/ProjectSettingsModal';

function fakeApi() {
  const projects: Project[] = [];
  const accounts: ProjectAccount[] = [];
  const api: ProjectsApi = {
    list: async () => projects,
    create: async ({ name }) => {
      const p: Project = {
        id: `p${projects.length}`,
        name,
        icon: '📁',
        pinned: false,
        instructions: '',
        syncRulesFile: false,
        autoContinueOnReset: false,
      };
      projects.push(p);
      return p;
    },
    update: async (id, patch) => Object.assign(projects.find((p) => p.id === id)!, patch),
    remove: async () => {},
    accounts: {
      list: async () => accounts,
      save: async (_pid, a) => {
        const saved = { ...a, id: a.id ?? `a${accounts.length}` } as ProjectAccount;
        accounts.push(saved);
        return saved;
      },
      test: async () => ({ ok: true }),
      remove: async () => {},
    },
  };
  return { api, projects, accounts };
}

describe('projects settings ui', () => {
  it('creates a project and ignores blank names', async () => {
    const { api, projects } = fakeApi();
    expect(await createProject(api, '   ')).toBeNull();
    expect((await createProject(api, ' Receptor Index '))?.name).toBe('Receptor Index');
    expect(projects).toHaveLength(1);
  });

  it('pins and unpins', async () => {
    const { api } = fakeApi();
    const p = (await createProject(api, 'Receptor Index'))!;
    expect((await togglePin(api, p)).pinned).toBe(true);
    expect((await togglePin(api, p)).pinned).toBe(false);
  });

  it('selects coordinator and threads models with provider and model names', async () => {
    const { api } = fakeApi();
    const p = (await createProject(api, 'X'))!;
    const opts = modelOptions([{ name: 'Anthropic', models: ['claude-opus-5-5'] }]);
    expect(opts).toEqual([{ value: 'Anthropic/claude-opus-5-5', label: 'Anthropic · claude-opus-5-5' }]);
    await selectModel(api, p, 'coordinatorModel', opts[0].value);
    await selectModel(api, p, 'threadModel', 'Anthropic/claude-haiku-5-5');
    expect(p).toMatchObject({ coordinatorModel: opts[0].value, threadModel: 'Anthropic/claude-haiku-5-5' });
  });

  it('submits an account form and rejects empty secrets', async () => {
    const { api, accounts } = fakeApi();
    expect(await submitAccount(api, 'p0', { provider: 'grok', label: '', secret: '  ' })).toBeNull();
    const saved = await submitAccount(api, 'p0', { provider: 'grok', label: '', secret: ' key ' });
    expect(saved).toMatchObject({ provider: 'grok', label: 'grok', secret: 'key' });
    expect(accounts).toHaveLength(1);
  });

  it('toggles auto-continue and keeps the instruction limit', async () => {
    const { api } = fakeApi();
    const p = (await createProject(api, 'X'))!;
    expect((await setAutoContinue(api, p, true)).autoContinueOnReset).toBe(true);
    expect(INSTRUCTIONS_LIMIT).toBe(16000);
  });
});
