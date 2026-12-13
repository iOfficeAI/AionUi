// @vitest-environment jsdom
/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/common', () => ({ ipcBridge: {} }));
vi.mock('@/renderer/pages/conversation/Preview', () => ({ usePreviewContext: () => ({ openPreview: vi.fn() }) }));
vi.mock('@/renderer/pages/conversation/explorer/ExplorerContainer', () => ({ buildExplorerPreviewPayload: vi.fn() }));

import {
  ProjectRightPanelView,
  type ProjectPanelTab,
  type ProjectRightPanelViewProps,
  type ProjectThreadView,
  pickArtifacts,
  projectThreadsApi,
  resolveRunnerProjectId,
  startProjectThread,
  toThreadView,
} from '@/renderer/components/projects/ProjectRightPanel';

beforeAll(() => {
  // Arco's responsive/observer hooks need these in jsdom.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const threads: ProjectThreadView[] = [
  {
    id: 'a',
    title: 'Fix login race',
    model: 'Claude Code · claude-opus-5-5',
    status: 'running',
    prNumber: 63,
    updatedAt: 3,
  },
  { id: 'b', title: 'Write release notes', model: 'Codex CLI · gpt-5.5-codex', status: 'rate_limited', updatedAt: 2 },
  { id: 'c', title: 'Old migration', model: 'Aion CLI', status: 'failed', updatedAt: 1 },
  { id: 'd', title: 'Changelog', model: 'Gemini CLI', status: 'done', updatedAt: 0 },
];

const row = (id: string) => document.querySelector(`[data-thread-id="${id}"]`) as HTMLElement;

function renderPanel(overrides: Partial<ProjectRightPanelViewProps> = {}) {
  const props: ProjectRightPanelViewProps = {
    tab: 'threads',
    onTabChange: vi.fn(),
    threads,
    activeThreadId: 'a',
    artifacts: pickArtifacts(['docs/release-plan.md', 'slides/q3.pptx', 'fix.patch', 'README.md', 'RULES.md']),
    contextFiles: [
      { name: 'RULES.md', exists: true },
      { name: 'STATE.md', exists: true },
      { name: 'AGENTS.md', exists: true },
      { name: 'WORKMAP.md', exists: false },
    ],
    notes: '',
    onNotesChange: vi.fn(),
    onOpenThread: vi.fn(),
    onOpenFile: vi.fn(),
    onStartThread: vi.fn().mockResolvedValue(undefined),
    onOpenSkills: vi.fn(),
    ...overrides,
  };
  // Stateful wrapper so tab clicks actually switch panes.
  const Harness = () => {
    const [tab, setTab] = React.useState<ProjectPanelTab>(props.tab);
    return React.createElement(ProjectRightPanelView, {
      ...props,
      tab,
      onTabChange: (next) => {
        props.onTabChange(next);
        setTab(next);
      },
    });
  };
  render(React.createElement(Harness));
  return props;
}

describe('project workspace right panel', () => {
  it('switches between Threads and Context tabs', () => {
    const props = renderPanel();
    const [threadsTab, contextTab] = screen.getAllByRole('tab');
    expect(threadsTab).toHaveTextContent('Threads');
    expect(threadsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-tab', 'threads');

    fireEvent.click(contextTab);
    expect(props.onTabChange).toHaveBeenCalledWith('context');
    const pane = screen.getByRole('tabpanel');
    expect(pane).toHaveAttribute('data-tab', 'context');
    expect(contextTab).toHaveAttribute('aria-selected', 'true');
    for (const name of ['RULES.md', 'STATE.md', 'AGENTS.md', 'WORKMAP.md']) {
      expect(within(pane).getAllByText(name)).toHaveLength(1); // listed once, no duplicates
    }
    expect(within(pane).getByText('WORKMAP.md').closest('button')).toBeDisabled();
    fireEvent.click(within(pane).getByText('RULES.md'));
    expect(props.onOpenFile).toHaveBeenCalledWith('RULES.md');
    fireEvent.click(within(pane).getByText('Manage skills'));
    expect(props.onOpenSkills).toHaveBeenCalled();
    expect(within(pane).getByPlaceholderText('Notes for this project…')).toBeInTheDocument();

    fireEvent.click(threadsTab);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-tab', 'threads');
  });

  it('renders exact model badges, live status, PR pill and Running/Idle groups', () => {
    const props = renderPanel();

    expect(within(row('a')).getByText('Claude Code · claude-opus-5-5')).toBeInTheDocument();
    expect(within(row('a')).getByText('Running')).toBeInTheDocument();
    expect(within(row('a')).getByText('#63')).toBeInTheDocument();
    expect(row('a')).toHaveAttribute('aria-current', 'true');
    expect(within(row('b')).getByText('Codex CLI · gpt-5.5-codex')).toBeInTheDocument();
    expect(within(row('b')).getByText('Rate-Limited')).toBeInTheDocument();
    expect(within(row('c')).getByText('Failed')).toBeInTheDocument();
    expect(within(row('d')).getByText('Done')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-model-badge]')).toHaveLength(4);

    // Running group (running + rate-limited) precedes the Idle group.
    const order = [...document.querySelectorAll('[data-thread-id]')].map((el) => el.getAttribute('data-thread-id'));
    expect(order).toEqual(['a', 'b', 'c', 'd']);

    fireEvent.click(row('c'));
    expect(props.onOpenThread).toHaveBeenCalledWith('c');
  });

  it('derives the badge and status from a real project conversation', () => {
    const conversation = {
      id: 'x',
      name: 'Coordinator',
      type: 'acp',
      created_at: 0,
      modified_at: 5,
      extra: { backend: 'claude', current_model_id: 'claude-opus-5-5' },
      assistant: { id: 'bare:1', source: 'generated', name: 'Claude Code', avatar: '', backend: 'claude' },
      runtime: {
        state: 'running',
        can_send_message: false,
        has_task: true,
        is_processing: true,
        pending_confirmations: 0,
        turn_id: 't',
      },
    } as unknown as TChatConversation;
    expect(toThreadView(conversation)).toMatchObject({ model: 'Claude Code · claude-opus-5-5', status: 'running' });
    const codex = { ...conversation, type: 'codex', assistant: undefined, runtime: undefined, status: 'finished' };
    (codex as { extra: unknown }).extra = { codexModel: 'gpt-5.5-codex' };
    expect(toThreadView(codex as TChatConversation)).toMatchObject({
      model: 'Codex CLI · gpt-5.5-codex',
      status: 'done',
    });
  });

  it('renders clickable artifact preview cards for generated docs, slides and diffs', () => {
    const props = renderPanel();
    const cards = [...document.querySelectorAll('[data-artifact-grid] [data-artifact]')];
    expect(cards.map((card) => card.getAttribute('data-artifact'))).toEqual([
      'docs/release-plan.md',
      'fix.patch',
      'slides/q3.pptx',
    ]);
    fireEvent.click(screen.getByText('q3.pptx'));
    expect(props.onOpenFile).toHaveBeenCalledWith('slides/q3.pptx');

    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'release' } });
    expect(document.querySelectorAll('[data-artifact]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-thread-id]')).toHaveLength(1);
  });

  it('+ New Thread dispatches straight to projects:threads:start', async () => {
    vi.spyOn(projectThreadsApi.listProjects, 'invoke').mockResolvedValue([{ id: 'runner-1', repoPath: '/repo/demo' }]);
    const invoke = vi.spyOn(projectThreadsApi.start, 'invoke').mockResolvedValue({ conversationId: 'new' });
    renderPanel({ onStartThread: (title) => startProjectThread({ projectId: 'p1', title }, '/repo/demo/') });

    fireEvent.click(screen.getByRole('button', { name: /New Thread/ }));
    const input = screen.getByPlaceholderText('What should this thread do? Enter to start');
    fireEvent.change(input, { target: { value: 'Add rate-limit retry' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
    });

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ projectId: 'runner-1', title: 'Add rate-limit retry' });
    await waitFor(() => expect(screen.queryByPlaceholderText('What should this thread do? Enter to start')).toBeNull());
  });

  it('maps the open project onto the projects backend id and surfaces backend failures', async () => {
    const projects = [
      { id: 'a', repoPath: '/repo/a' },
      { id: 'project_01x', repoPath: '/repo/x' },
    ];
    expect(resolveRunnerProjectId(projects, 'project_01x', '/elsewhere')).toBe('project_01x');
    expect(resolveRunnerProjectId(projects, 'project_02', '/repo/a/')).toBe('a');
    expect(resolveRunnerProjectId(projects, 'project_02', '/repo/none')).toBeUndefined();
    expect(resolveRunnerProjectId(projects, 'project_02')).toBeUndefined();

    vi.spyOn(projectThreadsApi.listProjects, 'invoke').mockResolvedValue(projects);
    const start = vi.spyOn(projectThreadsApi.start, 'invoke');
    await expect(startProjectThread({ projectId: 'zzz', title: 't' }, '/repo/none')).rejects.toThrow(
      /No matching project/
    );
    expect(start).not.toHaveBeenCalled();
    start.mockResolvedValue({ ok: false, error: 'PROJECT_REQUEST_FAILED' });
    await expect(startProjectThread({ projectId: 'a', title: 't' })).rejects.toThrow('PROJECT_REQUEST_FAILED');
  });
});
