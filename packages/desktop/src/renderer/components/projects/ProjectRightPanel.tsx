/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Project view right panel: `Threads | Context`.
 *
 * Mounted by Layout in place of the generic project panel host whenever a
 * project-bound conversation is open (normal chats and the start screen never
 * see it). It reuses the host's column chrome (width / collapse / drag handle)
 * and the explorer's tab-bar styling, and reads only existing data sources:
 * - threads   → the project's sidebar group (`/api/sidebar/items`, live via
 *               `conversation.listChanged` + polling while something runs)
 * - artifacts → the project workspace file list (`/api/fs/list`)
 * - context   → well-known project files, opened in the native preview panel
 * `+ New Thread` dispatches straight to `projects:threads:start`.
 */

import { Badge, Button, Input, Message, Tag } from '@arco-design/web-react';
import { Code, FileText, Lightning, Notes, Plus, Search, Table } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';

import { ipcBridge } from '@/common';
import type { TChatConversation } from '@/common/config/storage';
import type { ProjectConfig } from '@/common/projects/types';
import { bridge } from '@/common/platform/bridge';
import type { SidebarItem } from '@/common/types/sidebar';
import { useResizableSplit } from '@/renderer/hooks/ui/useResizableSplit';
import { usePreviewContext } from '@/renderer/pages/conversation/Preview';
import { buildExplorerPreviewPayload } from '@/renderer/pages/conversation/explorer/ExplorerContainer';
import { useCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import {
  MIN_CHAT_PANEL_PX,
  MIN_PREVIEW_PANEL_PX,
  PREVIEW_REGION_CHROME_PX,
} from '@/renderer/pages/conversation/utils/layoutCalc';
import { classifyPreviewError, previewErrorToI18nKey } from '@/renderer/utils/previewError';
import {
  dispatchWorkspaceHasFilesEvent,
  dispatchWorkspaceToggleEvent,
} from '@/renderer/utils/workspace/workspaceEvents';

// ---------------------------------------------------------------------------
// Contract: projects:threads:start
// ---------------------------------------------------------------------------

export type ProjectThreadStatus = 'running' | 'waiting_input' | 'rate_limited' | 'done' | 'failed' | 'idle';

export type StartProjectThread = { projectId: string; title: string };

/** Whatever the backend returns; the projects bridge reports failures as `{ ok: false }`. */
export type StartProjectThreadResult = { id?: string; conversationId?: string; ok?: boolean; error?: string } | void;

export const projectThreadsApi = {
  start: bridge.buildProvider<StartProjectThreadResult, StartProjectThread>('projects:threads:start'),
  listProjects: bridge.buildProvider<Pick<ProjectConfig, 'id' | 'repoPath'>[], void>('projects:list'),
};

const START_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), START_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');

/**
 * The open project is identified by its aioncore id + workspace path; the
 * projects backend keys projects by its own id. Match by id first, then by
 * `repoPath` === workspace path.
 */
export function resolveRunnerProjectId(
  projects: Pick<ProjectConfig, 'id' | 'repoPath'>[],
  projectId: string,
  workspacePath?: string
): string | undefined {
  if (projects.some((project) => project.id === projectId)) return projectId;
  if (!workspacePath) return undefined;
  const target = normalizePath(workspacePath);
  return projects.find((project) => normalizePath(project.repoPath) === target)?.id;
}

/** Dispatch a new thread directly — no plan review step in between. */
export async function startProjectThread(
  params: StartProjectThread,
  workspacePath?: string
): Promise<StartProjectThreadResult> {
  const projects = await withTimeout(projectThreadsApi.listProjects.invoke(), 'projects:list');
  const projectId = resolveRunnerProjectId(Array.isArray(projects) ? projects : [], params.projectId, workspacePath);
  if (!projectId) throw new Error('No matching project configured');
  const result = await withTimeout(projectThreadsApi.start.invoke({ ...params, projectId }), 'projects:threads:start');
  if (result && result.ok === false) throw new Error(result.error ?? 'projects:threads:start failed');
  return result;
}

// ---------------------------------------------------------------------------
// View models (pure, unit-tested)
// ---------------------------------------------------------------------------

export type ProjectThreadView = {
  id: string;
  title: string;
  /** Exact model badge, e.g. `Claude Code · claude-opus-5-5`. */
  model: string;
  status: ProjectThreadStatus;
  prNumber?: number;
  updatedAt: number;
};

const BACKEND_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
  aionrs: 'Aion CLI',
  qwen: 'Qwen Code',
};

const BUSY_STATES = new Set(['starting', 'running', 'cancelling', 'restarting']);

/** `Agent · exact-model-id`, or just the agent when no model is pinned yet. */
export function conversationModelLabel(conversation: TChatConversation): string {
  const extra = (conversation.extra ?? {}) as Record<string, unknown>;
  const backend = typeof extra.backend === 'string' ? extra.backend : conversation.type;
  const agent =
    conversation.assistant?.name ||
    (typeof extra.agent_name === 'string' && extra.agent_name) ||
    BACKEND_LABELS[backend] ||
    backend;
  const pinned =
    (typeof extra.current_model_id === 'string' && extra.current_model_id) ||
    (typeof extra.codexModel === 'string' && extra.codexModel) ||
    ('model' in conversation ? conversation.model?.use_model : undefined);
  return pinned ? `${agent} · ${pinned}` : agent;
}

export function conversationThreadStatus(conversation: TChatConversation): ProjectThreadStatus {
  const runtime = conversation.runtime;
  if (runtime?.state === 'waiting_confirmation') return 'waiting_input';
  if (runtime?.is_processing || (runtime && BUSY_STATES.has(runtime.state)) || conversation.status === 'running') {
    return 'running';
  }
  return conversation.status === 'finished' ? 'done' : 'idle';
}

export function toThreadView(conversation: TChatConversation): ProjectThreadView {
  const pr = (conversation.extra as Record<string, unknown> | undefined)?.pr_number;
  return {
    id: conversation.id,
    title: conversation.name,
    model: conversationModelLabel(conversation),
    status: conversationThreadStatus(conversation),
    prNumber: typeof pr === 'number' ? pr : undefined,
    updatedAt: conversation.modified_at,
  };
}

const ACTIVE_STATUSES: ReadonlySet<ProjectThreadStatus> = new Set(['running', 'waiting_input', 'rate_limited']);

export function groupThreads(threads: ProjectThreadView[]) {
  const byRecent = [...threads].toSorted((a, b) => b.updatedAt - a.updatedAt);
  return {
    running: byRecent.filter((thread) => ACTIVE_STATUSES.has(thread.status)),
    idle: byRecent.filter((thread) => !ACTIVE_STATUSES.has(thread.status)),
  };
}

export const CONTEXT_FILES = ['RULES.md', 'STATE.md', 'AGENTS.md', 'WORKMAP.md'] as const;

export type ArtifactKind = 'doc' | 'slides' | 'diff' | 'sheet';
export type ProjectArtifact = { path: string; name: string; kind: ArtifactKind };

const ARTIFACT_EXTENSIONS: Record<string, ArtifactKind> = {
  md: 'doc',
  pdf: 'doc',
  docx: 'doc',
  html: 'doc',
  pptx: 'slides',
  key: 'slides',
  diff: 'diff',
  patch: 'diff',
  xlsx: 'sheet',
  csv: 'sheet',
};
const ARTIFACT_DIRS = new Set(['artifacts', 'docs', 'slides', 'reports', 'diffs', 'output']);
const MAX_ARTIFACTS = 6;

/** Generated docs / slides / diffs, from the flat workspace file list. */
export function pickArtifacts(relativePaths: string[]): ProjectArtifact[] {
  const artifacts: ProjectArtifact[] = [];
  for (const path of relativePaths) {
    const segments = path.split('/');
    if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules')) continue;
    const name = segments[segments.length - 1];
    const kind = ARTIFACT_EXTENSIONS[name.split('.').pop()?.toLowerCase() ?? ''];
    if (!kind) continue;
    const inArtifactDir = segments.length > 1 && ARTIFACT_DIRS.has(segments[0].toLowerCase());
    if (inArtifactDir || kind === 'diff' || kind === 'slides') artifacts.push({ path, name, kind });
  }
  return artifacts.toSorted((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_ARTIFACTS);
}

// ---------------------------------------------------------------------------
// Data hooks (shared with ProjectWorkspaceView through the SWR cache)
// ---------------------------------------------------------------------------

export function useProjectDetail(projectId: string | null) {
  // Same key + fetcher as ExplorerContainer, so both share one cached detail.
  return useSWR(projectId ? `explorer-project/${projectId}` : null, (key: string) =>
    ipcBridge.project.get.invoke({ project_id: key.slice('explorer-project/'.length) })
  );
}

export function useProjectThreads(projectId: string | null) {
  const [live, setLive] = useState(false);
  const swr = useSWR(
    projectId ? `project-threads/${projectId}` : null,
    async () => {
      const page = await ipcBridge.sidebar.items.invoke({ scope: `project:${projectId}`, limit: 50 });
      return (page.items as SidebarItem[])
        .filter((item): item is Extract<SidebarItem, { type: 'conversation' }> => item.type === 'conversation')
        .map((item) => item.conversation);
    },
    { refreshInterval: live ? 4000 : 0 }
  );
  const { data, mutate } = swr;
  useEffect(() => {
    setLive(Boolean(data?.some((conversation) => ACTIVE_STATUSES.has(conversationThreadStatus(conversation)))));
  }, [data]);
  useEffect(() => {
    if (!projectId) return;
    return ipcBridge.conversation.listChanged.on(() => void mutate());
  }, [projectId, mutate]);
  return swr;
}

function useProjectFiles(root: string | undefined) {
  return useSWR(root ? `project-files/${root}` : null, async () => {
    const files = await ipcBridge.fs.listWorkspaceFiles.invoke({ root: root as string });
    return files.map((file) => file.relativePath.replace(/\\/g, '/'));
  });
}

// ---------------------------------------------------------------------------
// Width engine (default inside 320–380px, resizable, clamped to the row)
// ---------------------------------------------------------------------------

export const PROJECT_PANEL_DEFAULT_PX = 352;
const PROJECT_PANEL_MIN_PX = 300;
const PROJECT_PANEL_MAX_PX = 560;

export function useProjectRightPanelWidth(availableWidth: number, isPreviewOpen: boolean) {
  const { splitRatio: requested, createDragHandle } = useResizableSplit({
    unit: 'px',
    defaultWidth: PROJECT_PANEL_DEFAULT_PX,
    minWidth: PROJECT_PANEL_MIN_PX,
    maxWidth: PROJECT_PANEL_MAX_PX,
    storageKey: 'project-right-panel-width-px',
  });
  const reserve = MIN_CHAT_PANEL_PX + (isPreviewOpen ? MIN_PREVIEW_PANEL_PX + PREVIEW_REGION_CHROME_PX : 0);
  const widthPx = Math.max(PROJECT_PANEL_MIN_PX, Math.min(requested, availableWidth - reserve));
  return { widthPx, createDragHandle };
}

/** Header settings trigger → right panel jumps to `Context`. */
export const PROJECT_SETTINGS_EVENT = 'aion:project-settings-open';

// ---------------------------------------------------------------------------
// Presentational view (unit-tested)
// ---------------------------------------------------------------------------

export type ProjectPanelTab = 'threads' | 'context';

export type ProjectRightPanelViewProps = {
  tab: ProjectPanelTab;
  onTabChange: (tab: ProjectPanelTab) => void;
  threads: ProjectThreadView[];
  activeThreadId?: string | null;
  artifacts: ProjectArtifact[];
  contextFiles: Array<{ name: string; exists: boolean }>;
  notes: string;
  onNotesChange: (notes: string) => void;
  onOpenThread: (id: string) => void;
  onOpenFile: (relativePath: string) => void;
  onStartThread: (title: string) => Promise<unknown>;
  onOpenSkills: () => void;
};

const STATUS_BADGE: Record<
  ProjectThreadStatus,
  { status: 'processing' | 'warning' | 'success' | 'error' | 'default'; key: string; label: string }
> = {
  running: { status: 'processing', key: 'running', label: 'Running' },
  waiting_input: { status: 'warning', key: 'waiting', label: 'Waiting' },
  rate_limited: { status: 'warning', key: 'rateLimited', label: 'Rate-Limited' },
  done: { status: 'success', key: 'done', label: 'Done' },
  failed: { status: 'error', key: 'failed', label: 'Failed' },
  idle: { status: 'default', key: 'idle', label: 'Idle' },
};

const ARTIFACT_ICON: Record<ArtifactKind, React.ReactNode> = {
  doc: <FileText size={16} />,
  slides: <Notes size={16} />,
  diff: <Code size={16} />,
  sheet: <Table size={16} />,
};

const SectionTitle: React.FC<{ children: React.ReactNode; count?: number }> = ({ children, count }) => (
  <div className='flex items-center gap-6px px-8px pt-12px pb-4px text-12px text-t-secondary'>
    <span>{children}</span>
    {count !== undefined && <span className='text-t-tertiary'>{count}</span>}
  </div>
);

export const ProjectRightPanelView: React.FC<ProjectRightPanelViewProps> = ({
  tab,
  onTabChange,
  threads,
  activeThreadId,
  artifacts,
  contextFiles,
  notes,
  onNotesChange,
  onOpenThread,
  onOpenFile,
  onStartThread,
  onOpenSkills,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const needle = query.trim().toLowerCase();
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const { running, idle } = groupThreads(threads.filter((thread) => matches(thread.title) || matches(thread.model)));
  const shownArtifacts = artifacts.filter((artifact) => matches(artifact.path));

  const submitDraft = async () => {
    const title = draft?.trim();
    if (!title || starting) return;
    setStarting(true);
    try {
      await onStartThread(title);
      setDraft(null);
    } catch {
      Message.error(t('project.workspace.startFailed', { defaultValue: 'Could not start the thread' }));
    } finally {
      setStarting(false);
    }
  };

  const tabButton = (key: ProjectPanelTab, label: string) => (
    <Button
      type='text'
      size='small'
      role='tab'
      aria-selected={tab === key}
      className={`flex-shrink-0 !px-8px ${tab === key ? '!text-t-primary !font-medium !bg-2' : '!text-t-secondary'}`}
      onClick={() => onTabChange(key)}
    >
      {label}
    </Button>
  );

  const threadRow = (thread: ProjectThreadView) => {
    const badge = STATUS_BADGE[thread.status];
    const active = thread.id === activeThreadId;
    return (
      <button
        key={thread.id}
        type='button'
        data-thread-id={thread.id}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpenThread(thread.id)}
        className={`w-full text-left flex flex-col gap-4px px-8px py-8px rd-8px border-none cursor-pointer ${
          active ? 'bg-fill-3' : 'bg-transparent hover:bg-fill-2'
        }`}
      >
        <span className='flex items-center gap-6px min-w-0 w-full'>
          <span className='flex-1 min-w-0 truncate text-14px text-t-primary' title={thread.title}>
            {thread.title}
          </span>
          {thread.prNumber !== undefined && (
            <Tag size='small' color='arcoblue' className='flex-shrink-0'>
              #{thread.prNumber}
            </Tag>
          )}
        </span>
        <span className='flex items-center gap-8px min-w-0 w-full'>
          <Tag size='small' className='min-w-0 max-w-full !inline-flex' title={thread.model} data-model-badge>
            <span className='truncate'>{thread.model}</span>
          </Tag>
          <span className='flex items-center gap-6px flex-shrink-0 whitespace-nowrap text-12px text-t-secondary'>
            <Badge status={badge.status} />
            {t(`project.workspace.status.${badge.key}`, { defaultValue: badge.label })}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className='h-full flex flex-col min-h-0' data-project-right-panel-view>
      {/* Same tab bar chrome + 12px baseline as the explorer's Files | Changes. */}
      <div
        role='tablist'
        className='flex items-center gap-2px ps-12px pe-8px py-4px flex-shrink-0 border-b border-[var(--bg-3)]'
      >
        {tabButton('threads', t('project.workspace.tabs.threads', { defaultValue: 'Threads' }))}
        {tabButton('context', t('project.workspace.tabs.context', { defaultValue: 'Context' }))}
      </div>

      {tab === 'threads' ? (
        <div className='flex-1 min-h-0 overflow-y-auto ps-12px pe-8px pb-12px' role='tabpanel' data-tab='threads'>
          <div className='flex items-center gap-8px pt-8px'>
            <Input
              allowClear
              size='small'
              value={query}
              onChange={setQuery}
              prefix={<Search size={14} />}
              placeholder={t('project.workspace.searchPlaceholder', { defaultValue: 'Search' })}
              className='flex-1 min-w-0'
            />
            <Button
              size='small'
              type='primary'
              className='flex-shrink-0 !inline-flex items-center gap-4px'
              onClick={() => setDraft((current) => current ?? '')}
            >
              <Plus size={14} className='flex' fill='currentColor' />
              {t('project.workspace.newThread', { defaultValue: 'New Thread' })}
            </Button>
          </div>
          {draft !== null && (
            <Input
              autoFocus
              size='small'
              className='mt-8px'
              value={draft}
              disabled={starting}
              onChange={setDraft}
              onPressEnter={() => void submitDraft()}
              onKeyDown={(event) => event.key === 'Escape' && setDraft(null)}
              placeholder={t('project.workspace.newThreadPlaceholder', {
                defaultValue: 'What should this thread do? Enter to start',
              })}
              suffix={
                <Lightning
                  size={14}
                  className='cursor-pointer text-t-secondary'
                  onClick={() => void submitDraft()}
                  aria-label={t('project.workspace.startThread', { defaultValue: 'Start thread' })}
                />
              }
            />
          )}

          {shownArtifacts.length > 0 && (
            <>
              <SectionTitle count={shownArtifacts.length}>
                {t('project.workspace.artifacts', { defaultValue: 'Artifacts' })}
              </SectionTitle>
              <div className='grid grid-cols-2 gap-6px' data-artifact-grid>
                {shownArtifacts.map((artifact) => (
                  <button
                    key={artifact.path}
                    type='button'
                    data-artifact={artifact.path}
                    title={artifact.path}
                    onClick={() => onOpenFile(artifact.path)}
                    className='flex flex-col items-start gap-6px p-8px rd-8px border border-solid border-[var(--bg-3)] bg-fill-1 hover:bg-fill-2 cursor-pointer text-left min-w-0'
                  >
                    <span className='text-t-secondary flex'>{ARTIFACT_ICON[artifact.kind]}</span>
                    <span className='w-full truncate text-13px text-t-primary'>{artifact.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <SectionTitle count={running.length}>
            {t('project.workspace.groups.running', { defaultValue: 'Running' })}
          </SectionTitle>
          {running.length ? (
            running.map(threadRow)
          ) : (
            <div className='px-8px py-4px text-12px text-t-tertiary'>
              {t('project.workspace.noRunning', { defaultValue: 'Nothing running' })}
            </div>
          )}
          <SectionTitle count={idle.length}>
            {t('project.workspace.groups.idle', { defaultValue: 'Idle' })}
          </SectionTitle>
          {idle.map(threadRow)}
        </div>
      ) : (
        <div className='flex-1 min-h-0 overflow-y-auto ps-12px pe-8px pb-12px' role='tabpanel' data-tab='context'>
          <SectionTitle>{t('project.workspace.projectFiles', { defaultValue: 'Project files' })}</SectionTitle>
          {contextFiles.map(({ name, exists }) => (
            <button
              key={name}
              type='button'
              disabled={!exists}
              onClick={() => onOpenFile(name)}
              className={`w-full flex items-center gap-8px px-8px py-6px rd-8px border-none bg-transparent text-left ${
                exists ? 'cursor-pointer hover:bg-fill-2 text-t-primary' : 'cursor-default text-t-tertiary'
              }`}
            >
              <FileText size={16} className='flex-shrink-0 flex' />
              <span className='flex-1 min-w-0 truncate text-14px'>{name}</span>
              {!exists && (
                <span className='flex-shrink-0 text-12px'>
                  {t('project.workspace.missing', { defaultValue: 'Not found' })}
                </span>
              )}
            </button>
          ))}

          <SectionTitle>{t('common.skills')}</SectionTitle>
          <button
            type='button'
            onClick={onOpenSkills}
            className='w-full flex items-center gap-8px px-8px py-6px rd-8px border-none bg-transparent text-left cursor-pointer hover:bg-fill-2 text-t-primary'
          >
            <Lightning size={16} className='flex-shrink-0 flex' />
            <span className='flex-1 min-w-0 truncate text-14px'>
              {t('project.workspace.manageSkills', { defaultValue: 'Manage skills' })}
            </span>
          </button>

          <SectionTitle>{t('project.workspace.notes', { defaultValue: 'Notes' })}</SectionTitle>
          <div className='px-8px'>
            <Input.TextArea
              value={notes}
              onChange={onNotesChange}
              autoSize={{ minRows: 4, maxRows: 14 }}
              placeholder={t('project.workspace.notesPlaceholder', { defaultValue: 'Notes for this project…' })}
            />
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Container (data wiring) — mounted by Layout for project conversations only
// ---------------------------------------------------------------------------

const notesKey = (projectId: string) => `aion:project-notes:${projectId}`;

export type ProjectRightPanelProps = {
  projectId: string;
  widthPx: number;
  collapsed: boolean;
  dragHandle?: React.ReactNode;
};

export const ProjectRightPanel: React.FC<ProjectRightPanelProps> = ({ projectId, widthPx, collapsed, dragHandle }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { openPreview } = usePreviewContext();
  const activeConversationId = useCurrentConversation();
  const [tab, setTab] = useState<ProjectPanelTab>('threads');
  const [notes, setNotes] = useState('');

  const { data: detail } = useProjectDetail(projectId);
  const workspace = detail?.explorer.entries.find((entry) => entry.pe_id === detail.explorer.workspace_pe_id);
  const { data: conversations } = useProjectThreads(projectId);
  const { data: files } = useProjectFiles(workspace?.display_path);

  const threads = useMemo(() => (conversations ?? []).map(toThreadView), [conversations]);
  const artifacts = useMemo(() => pickArtifacts(files ?? []), [files]);
  const contextFiles = useMemo(
    () => CONTEXT_FILES.map((name) => ({ name, exists: Boolean(files?.includes(name)) })),
    [files]
  );

  useEffect(() => {
    try {
      setNotes(localStorage.getItem(notesKey(projectId)) ?? '');
    } catch {
      setNotes('');
    }
  }, [projectId]);

  const handleNotes = useCallback(
    (value: string) => {
      setNotes(value);
      try {
        localStorage.setItem(notesKey(projectId), value);
      } catch {
        // storage unavailable — keep the in-memory value
      }
    },
    [projectId]
  );

  // Same signal the explorer sent, so the titlebar's panel toggle state matches.
  useEffect(() => {
    if (detail?.project_id === projectId)
      dispatchWorkspaceHasFilesEvent(detail.explorer.entries.length > 0, undefined, false);
  }, [projectId, detail]);

  useEffect(() => {
    const onSettings = () => {
      setTab('context');
      if (collapsed) dispatchWorkspaceToggleEvent();
    };
    window.addEventListener(PROJECT_SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(PROJECT_SETTINGS_EVENT, onSettings);
  }, [collapsed]);

  const openFile = useCallback(
    async (relativePath: string) => {
      if (!detail) return;
      try {
        const { content, contentType, metadata } = await buildExplorerPreviewPayload(
          detail.explorer.workspace_pe_id,
          relativePath
        );
        openPreview(content, contentType, metadata);
      } catch (error) {
        Message.error(t(previewErrorToI18nKey(classifyPreviewError(error))));
      }
    },
    [detail, openPreview, t]
  );

  return (
    <div
      data-project-right-panel
      data-project-panel-host
      data-collapsed={collapsed ? 'true' : 'false'}
      className='!bg-1 h-full flex-shrink-0 overflow-hidden relative'
      style={{ width: collapsed ? '0px' : `${widthPx}px`, borderLeft: collapsed ? 'none' : '1px solid var(--bg-3)' }}
    >
      {!collapsed && dragHandle}
      <ProjectRightPanelView
        tab={tab}
        onTabChange={setTab}
        threads={threads}
        activeThreadId={activeConversationId}
        artifacts={artifacts}
        contextFiles={contextFiles}
        notes={notes}
        onNotesChange={handleNotes}
        onOpenThread={(id) => void navigate(`/conversation/${id}`)}
        onOpenFile={(path) => void openFile(path)}
        onStartThread={(title) => startProjectThread({ projectId, title }, workspace?.display_path)}
        onOpenSkills={() => void navigate('/settings/skills')}
      />
    </div>
  );
};
