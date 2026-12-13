/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Message, Modal, Select, Switch } from '@arco-design/web-react';
import { ipcBridge } from '@/common';
import { bridge } from '@/common/platform/bridge';
import classNames from 'classnames';
import React, { useEffect, useMemo, useState } from 'react';

export const INSTRUCTIONS_LIMIT = 16000;
export const ACCOUNT_PROVIDERS = ['claude', 'codex', 'gemini', 'grok'] as const;
export type AccountProvider = (typeof ACCOUNT_PROVIDERS)[number];
export type ProjectNav = 'general' | 'accounts' | 'memory' | 'environment';

export interface Project {
  id: string;
  name: string;
  icon: string;
  pinned: boolean;
  archived?: boolean;
  instructions: string;
  syncRulesFile: boolean;
  coordinatorModel?: string;
  threadModel?: string;
  autoContinueOnReset: boolean;
}

export interface ProjectAccount {
  id: string;
  provider: AccountProvider;
  label: string;
  secret: string;
}

export interface ModelOption {
  value: string;
  label: string;
}

/** IPC surface (`projects:*`); the backend handlers live outside this UI ticket. */
export interface ProjectsApi {
  list(): Promise<Project[]>;
  create(input: { name: string }): Promise<Project>;
  update(id: string, patch: Partial<Project>): Promise<Project>;
  remove(id: string): Promise<void>;
  accounts: {
    list(projectId: string): Promise<ProjectAccount[]>;
    save(projectId: string, account: Omit<ProjectAccount, 'id'> & { id?: string }): Promise<ProjectAccount>;
    test(projectId: string, id: string): Promise<{ ok: boolean; message?: string }>;
    remove(projectId: string, id: string): Promise<void>;
  };
}

const call = <T,>(key: string) => bridge.buildProvider<T, unknown>(key);
const ch = {
  list: call<Project[]>('projects:list'),
  create: call<Project>('projects:create'),
  update: call<Project>('projects:update'),
  remove: call<void>('projects:remove'),
  aList: call<ProjectAccount[]>('projects:accounts:list'),
  aSave: call<ProjectAccount>('projects:accounts:save'),
  aTest: call<{ ok: boolean; message?: string }>('projects:accounts:test'),
  aRemove: call<void>('projects:accounts:remove'),
};

export const projectsApi: ProjectsApi = {
  list: () => ch.list.invoke(undefined),
  create: (input) => ch.create.invoke(input),
  update: (id, patch) => ch.update.invoke({ id, patch }),
  remove: (id) => ch.remove.invoke({ id }),
  accounts: {
    list: (projectId) => ch.aList.invoke({ projectId }),
    save: (projectId, account) => ch.aSave.invoke({ projectId, account }),
    test: (projectId, id) => ch.aTest.invoke({ projectId, id }),
    remove: (projectId, id) => ch.aRemove.invoke({ projectId, id }),
  },
};

// ---- Pure actions (UI handlers delegate here; unit-tested without a DOM) ----

export async function createProject(api: ProjectsApi, name: string): Promise<Project | null> {
  const trimmed = name.trim();
  return trimmed ? api.create({ name: trimmed }) : null;
}

export const togglePin = (api: ProjectsApi, p: Project) => api.update(p.id, { pinned: !p.pinned });

export const selectModel = (api: ProjectsApi, p: Project, slot: 'coordinatorModel' | 'threadModel', value: string) =>
  api.update(p.id, { [slot]: value });

export const setAutoContinue = (api: ProjectsApi, p: Project, value: boolean) =>
  api.update(p.id, { autoContinueOnReset: value });

export async function submitAccount(
  api: ProjectsApi,
  projectId: string,
  draft: Omit<ProjectAccount, 'id'> & { id?: string }
): Promise<ProjectAccount | null> {
  if (!ACCOUNT_PROVIDERS.includes(draft.provider) || !draft.secret.trim()) return null;
  return api.accounts.save(projectId, {
    ...draft,
    label: draft.label.trim() || draft.provider,
    secret: draft.secret.trim(),
  });
}

export const modelOptions = (providers: { name: string; models: string[] }[]): ModelOption[] =>
  providers.flatMap((p) => p.models.map((m) => ({ value: `${p.name}/${m}`, label: `${p.name} · ${m}` })));

// ---- UI ----

const PROVIDER_LABEL: Record<AccountProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  grok: 'Grok',
};
const NAV: { key: ProjectNav; label: string }[] = [
  { key: 'general', label: 'General' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'memory', label: 'Memory' },
  { key: 'environment', label: 'Environment' },
];

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className='flex flex-col gap-8px mb-20px'>
    <div className='text-14px font-[500] text-t-primary'>{title}</div>
    {children}
  </div>
);

const AccountsPane: React.FC<{ project: Project; api: ProjectsApi }> = ({ project, api }) => {
  const [accounts, setAccounts] = useState<ProjectAccount[]>([]);
  const [draft, setDraft] = useState<Omit<ProjectAccount, 'id'> & { id?: string }>({
    provider: 'claude',
    label: '',
    secret: '',
  });
  const refresh = () =>
    api.accounts
      .list(project.id)
      .then(setAccounts)
      .catch(() => Message.error('Failed to load accounts'));
  useEffect(() => {
    void refresh();
  }, [project.id]);

  const submit = async () => {
    try {
      if (await submitAccount(api, project.id, draft)) {
        setDraft({ provider: draft.provider, label: '', secret: '' });
        await refresh();
      }
    } catch {
      Message.error('Failed to save account');
    }
  };

  return (
    <>
      <Section title='Accounts'>
        {accounts.length === 0 && <div className='text-12px text-t-secondary'>No accounts yet.</div>}
        {accounts.map((a) => (
          <div key={a.id} className='flex items-center gap-8px px-12px py-8px rd-8px bg-fill-2'>
            <span className='text-14px text-t-primary'>{PROVIDER_LABEL[a.provider]}</span>
            <span className='text-12px text-t-secondary truncate flex-1'>{a.label}</span>
            <Button size='mini' onClick={() => setDraft(a)}>
              Edit
            </Button>
            <Button
              size='mini'
              onClick={() =>
                void api.accounts
                  .test(project.id, a.id)
                  .then((r) => (r.ok ? Message.success('Connection OK') : Message.error(r.message ?? 'Test failed')))
                  .catch(() => Message.error('Test failed'))
              }
            >
              Test
            </Button>
            <Button
              size='mini'
              status='danger'
              onClick={() => void api.accounts.remove(project.id, a.id).then(refresh)}
            >
              Remove
            </Button>
          </div>
        ))}
      </Section>
      <Section title={draft.id ? 'Edit account' : 'Add account'}>
        <Select value={draft.provider} onChange={(provider: AccountProvider) => setDraft({ ...draft, provider })}>
          {ACCOUNT_PROVIDERS.map((k) => (
            <Select.Option key={k} value={k}>
              {PROVIDER_LABEL[k]}
            </Select.Option>
          ))}
        </Select>
        <Input placeholder='Label' value={draft.label} onChange={(label) => setDraft({ ...draft, label })} />
        <Input.Password
          placeholder='API key'
          value={draft.secret}
          onChange={(secret) => setDraft({ ...draft, secret })}
        />
        <div>
          <Button type='primary' disabled={!draft.secret.trim()} onClick={() => void submit()}>
            {draft.id ? 'Save' : 'Add account'}
          </Button>
        </div>
      </Section>
    </>
  );
};

interface Props {
  project: Project | null;
  visible: boolean;
  api?: ProjectsApi;
  onClose: () => void;
  onChange: (project: Project | null) => void;
}

const ProjectSettingsModal: React.FC<Props> = ({ project, visible, api = projectsApi, onClose, onChange }) => {
  const [nav, setNav] = useState<ProjectNav>('general');
  const [models, setModels] = useState<ModelOption[]>([]);
  const [instructions, setInstructions] = useState('');
  const [name, setName] = useState('');

  useEffect(() => {
    setInstructions(project?.instructions ?? '');
    setName(project?.name ?? '');
  }, [project?.id]);
  useEffect(() => {
    if (!visible) return;
    void ipcBridge.mode.listProviders
      .invoke()
      .then((ps) => setModels(modelOptions(ps)))
      .catch(() => setModels([]));
  }, [visible]);

  const patch = (p: Partial<Project>) =>
    project &&
    api
      .update(project.id, p)
      .then(onChange)
      .catch(() => Message.error('Failed to save'));
  const counter = useMemo(() => `${instructions.length.toLocaleString('en-US')} / 16,000`, [instructions]);
  if (!project) return null;

  return (
    <Modal visible={visible} onCancel={onClose} footer={null} title={null} style={{ width: 760 }} unmountOnExit>
      <div className='flex gap-24px min-h-420px'>
        <div className='flex flex-col gap-2px w-160px shrink-0'>
          <div className='text-16px font-[600] text-t-primary mb-12px'>Project settings</div>
          {NAV.map((n) => (
            <Button
              key={n.key}
              type='text'
              onClick={() => setNav(n.key)}
              className={classNames(
                '!justify-start !rd-8px !text-t-primary',
                nav === n.key ? '!bg-fill-3' : 'hover:!bg-fill-2'
              )}
            >
              {n.label}
            </Button>
          ))}
        </div>
        <div className='flex-1 min-w-0 max-h-560px overflow-y-auto pe-4px'>
          {nav === 'general' && (
            <>
              <Section title='Name and icon'>
                <div className='flex gap-8px'>
                  <Input
                    className='!w-56px'
                    value={project.icon}
                    maxLength={2}
                    onChange={(icon) => void patch({ icon })}
                  />
                  <Input
                    value={name}
                    onChange={setName}
                    onBlur={() => name.trim() && name !== project.name && void patch({ name: name.trim() })}
                  />
                </div>
              </Section>
              <Section title='Project instructions'>
                <Input.TextArea
                  autoSize={{ minRows: 5, maxRows: 10 }}
                  maxLength={INSTRUCTIONS_LIMIT}
                  value={instructions}
                  onChange={setInstructions}
                  onBlur={() => instructions !== project.instructions && void patch({ instructions })}
                />
                <div className='flex items-center justify-between text-12px text-t-secondary'>
                  <span className='flex items-center gap-8px'>
                    <Switch
                      size='small'
                      checked={project.syncRulesFile}
                      onChange={(syncRulesFile) => void patch({ syncRulesFile })}
                    />
                    Sync to RULES.md
                  </span>
                  <span>{counter}</span>
                </div>
              </Section>
              <Section title='Models'>
                <div className='text-12px text-t-secondary'>Coordinator</div>
                <Select
                  placeholder='Select model'
                  value={project.coordinatorModel}
                  options={models}
                  onChange={(v) => void patch({ coordinatorModel: v })}
                />
                <div className='text-12px text-t-secondary'>Threads</div>
                <Select
                  placeholder='Select model'
                  value={project.threadModel}
                  options={models}
                  onChange={(v) => void patch({ threadModel: v })}
                />
              </Section>
              <div className='flex items-center justify-between mb-20px'>
                <span className='text-14px text-t-primary'>Continue threads automatically when usage limits reset</span>
                <Switch
                  checked={project.autoContinueOnReset}
                  onChange={(autoContinueOnReset) => void patch({ autoContinueOnReset })}
                />
              </div>
              <div className='flex gap-8px'>
                <Button onClick={() => void patch({ archived: true }).then(onClose)}>Archive project</Button>
                <Button
                  status='danger'
                  onClick={() =>
                    Modal.confirm({
                      title: 'Delete project',
                      content: `Delete "${project.name}"? This cannot be undone.`,
                      onOk: () =>
                        api
                          .remove(project.id)
                          .then(() => {
                            onChange(null);
                            onClose();
                          })
                          .catch(() => Message.error('Failed to delete')),
                    })
                  }
                >
                  Delete project
                </Button>
              </div>
            </>
          )}
          {nav === 'accounts' && <AccountsPane project={project} api={api} />}
          {(nav === 'memory' || nav === 'environment') && (
            <div className='text-13px text-t-secondary'>Nothing to configure yet.</div>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default ProjectSettingsModal;
