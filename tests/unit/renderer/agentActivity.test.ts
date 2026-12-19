/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import type { TMessage } from '@/common/chat/chatLib';
import {
  applyAgentStreamFrame,
  extractAgentCommandsFromMessages,
  mergeAgentCommandEntries,
  type AgentCommandEntry,
} from '@renderer/pages/conversation/components/ChatLayout/TerminalPanel/agentActivity';

const frame = (overrides: Partial<IResponseMessage>): IResponseMessage => ({
  type: 'text',
  data: {},
  msg_id: 'msg-1',
  conversation_id: 'c1',
  ...overrides,
});

describe('extractAgentCommandsFromMessages', () => {
  it('extracts execute tool calls with rawInput.command and text output', () => {
    const messages = [
      {
        id: 'm1',
        type: 'acp_tool_call',
        conversation_id: 'c1',
        created_at: 100,
        content: {
          session_id: 's1',
          update: {
            sessionUpdate: 'tool_call_update',
            tool_call_id: 'call-1',
            status: 'completed',
            title: 'Run tests',
            kind: 'execute',
            rawInput: { command: 'npm test' },
            content: [{ type: 'content', content: { type: 'text', text: 'all green' } }],
          },
        },
      },
    ] as unknown as TMessage[];

    const entries = extractAgentCommandsFromMessages(messages);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'acp:call-1',
      command: 'npm test',
      output: 'all green',
      status: 'completed',
      source: 'tool',
    });
  });

  it('ignores non-execute ACP tool calls', () => {
    const messages = [
      {
        id: 'm1',
        type: 'acp_tool_call',
        conversation_id: 'c1',
        content: {
          session_id: 's1',
          update: {
            tool_call_id: 'call-2',
            status: 'completed',
            title: 'Read file',
            kind: 'read',
            rawInput: { path: '/tmp/file.ts' },
          },
        },
      },
    ] as unknown as TMessage[];

    expect(extractAgentCommandsFromMessages(messages)).toEqual([]);
  });

  it('extracts shell entries from tool_group exec confirmations', () => {
    const messages = [
      {
        id: 'g1',
        type: 'tool_group',
        conversation_id: 'c1',
        created_at: 200,
        content: [
          {
            call_id: 'call-3',
            name: 'Bash',
            status: 'Success',
            description: 'run build',
            confirmationDetails: { type: 'exec', title: 'Bash', command: 'npm run build', rootCommand: 'npm' },
            result_display: 'built ok',
          },
          {
            call_id: 'call-4',
            name: 'ReadFile',
            status: 'Success',
            description: 'read file',
          },
        ],
      },
    ] as unknown as TMessage[];

    const entries = extractAgentCommandsFromMessages(messages);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'tool_group:call-3',
      command: 'npm run build',
      output: 'built ok',
      status: 'completed',
    });
  });

  it('extracts shell entries from simple tool_call messages', () => {
    const messages = [
      {
        id: 't1',
        type: 'tool_call',
        conversation_id: 'c1',
        created_at: 300,
        content: { call_id: 'call-5', name: 'Bash', args: { command: 'git status' }, status: 'running', output: '' },
      },
      {
        id: 't2',
        type: 'tool_call',
        conversation_id: 'c1',
        created_at: 301,
        content: { call_id: 'call-6', name: 'ReadFile', args: { path: 'README.md' }, status: 'completed', output: 'x' },
      },
    ] as unknown as TMessage[];

    const entries = extractAgentCommandsFromMessages(messages);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: 'tool_call:call-5', command: 'git status', status: 'running' });
  });
});

describe('applyAgentStreamFrame', () => {
  it('adds a live terminal snapshot and updates it on exit', () => {
    const start = applyAgentStreamFrame(
      [],
      frame({
        type: 'acp_terminal_output',
        created_at: 1000,
        data: { terminal_id: 'term-1', command: 'echo hi', output: 'hi\n', truncated: false, exit_status: null },
      })
    );
    expect(start).toHaveLength(1);
    expect(start[0]).toMatchObject({ id: 'terminal:term-1', command: 'echo hi', output: 'hi\n', status: 'running' });

    const done = applyAgentStreamFrame(
      start,
      frame({
        type: 'acp_terminal_output',
        created_at: 2000,
        data: {
          terminal_id: 'term-1',
          command: 'echo hi',
          output: 'hi\nbye\n',
          truncated: false,
          exit_status: { exit_code: 0, signaled: false },
        },
      })
    );
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ output: 'hi\nbye\n', status: 'completed', exitCode: 0 });
  });

  it('marks signaled terminals as canceled and non-zero exits as failed', () => {
    const base: AgentCommandEntry[] = [];
    const failed = applyAgentStreamFrame(
      base,
      frame({
        type: 'acp_terminal_output',
        data: { terminal_id: 't2', command: 'false', output: '', exit_status: { exit_code: 2 } },
      })
    );
    expect(failed[0].status).toBe('failed');

    const canceled = applyAgentStreamFrame(
      base,
      frame({
        type: 'acp_terminal_output',
        data: { terminal_id: 't3', command: 'sleep 9', output: '', exit_status: { exit_code: null, signaled: true } },
      })
    );
    expect(canceled[0].status).toBe('canceled');
  });

  it('merges live ACP tool call updates and keeps the longer output snapshot', () => {
    const first = applyAgentStreamFrame(
      [],
      frame({
        type: 'acp_tool_call',
        created_at: 100,
        msg_id: 'm1',
        data: {
          session_id: 's1',
          update: {
            tool_call_id: 'call-9',
            status: 'in_progress',
            title: 'Run',
            kind: 'execute',
            rawInput: { command: 'ls' },
            content: [{ type: 'content', content: { type: 'text', text: 'a' } }],
          },
        },
      })
    );
    const second = applyAgentStreamFrame(
      first,
      frame({
        type: 'acp_tool_call',
        created_at: 200,
        msg_id: 'm2',
        data: {
          session_id: 's1',
          update: {
            tool_call_id: 'call-9',
            status: 'completed',
            title: 'Run',
            kind: 'execute',
            rawInput: { command: 'ls' },
            // Late update without content must not wipe the earlier output.
          },
        },
      })
    );

    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ command: 'ls', output: 'a', status: 'completed' });
  });

  it('ignores unrelated frames', () => {
    const entries: AgentCommandEntry[] = [];
    expect(applyAgentStreamFrame(entries, frame({ type: 'text', data: 'hello' }))).toBe(entries);
  });
});

describe('mergeAgentCommandEntries', () => {
  it('appends new entries and updates existing ones in place', () => {
    const base: AgentCommandEntry[] = [
      { id: 'a', command: 'one', output: 'out', status: 'running', source: 'tool', updatedAt: 1 },
      { id: 'b', command: 'two', output: 'x', status: 'completed', source: 'tool', updatedAt: 2 },
    ];
    const merged = mergeAgentCommandEntries(base, [
      { id: 'a', command: 'one', output: 'out more', status: 'completed', source: 'tool', updatedAt: 3 },
      { id: 'c', command: 'three', output: '', status: 'pending', source: 'tool', updatedAt: 4 },
    ]);

    expect(merged.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(merged[0]).toMatchObject({ output: 'out more', status: 'completed' });
  });
});
