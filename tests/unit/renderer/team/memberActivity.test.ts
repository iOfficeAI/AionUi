import { describe, expect, it } from 'vitest';
import {
  emptyMemberActivity,
  endMemberTurn,
  foldMemberActivity,
  messageToActivitySource,
  type ActivitySource,
} from '@/renderer/pages/team/memberStats/memberActivity';

const toolCall = (call_id: string, name: string, args: Record<string, unknown>, at = 0): ActivitySource => ({
  type: 'tool_call',
  content: { call_id, name, args },
  at,
  incoming: false,
});
const text = (at: number, incoming = false): ActivitySource => ({ type: 'text', content: {}, at, incoming });
const fold = (...sources: ActivitySource[]) => {
  const activity = emptyMemberActivity();
  sources.forEach((source) => foldMemberActivity(activity, source));
  return activity;
};
const MINUTE = 60_000;

describe('foldMemberActivity', () => {
  it('counts an action once however many times its frame repeats', () => {
    const activity = fold(toolCall('1', 'read_file', {}), toolCall('1', 'read_file', { Path: 'C:\\p\\a.js' }));

    expect(activity.actionIds.size).toBe(1);
    expect(activity.files.size).toBe(1);
  });

  it('counts one file across its stored, streamed and Claude spellings', () => {
    const activity = fold(
      toolCall('1', 'read_file', { Path: 'C:\\p\\a.js' }),
      toolCall('2', 'read_file', { path: 'c:/p/a.js' }),
      toolCall('3', 'Read a.js', { file_path: 'C:\\p\\a.js' })
    );

    expect(activity.actionIds.size).toBe(3);
    expect(activity.files.size).toBe(1);
  });

  it('counts commands without claiming files for them', () => {
    const activity = fold(
      toolCall('1', 'run_command', { CommandLine: 'type a.js' }),
      toolCall('2', 'run_command', { command_line: 'type b.js' }),
      toolCall('3', 'Read ground code', { command: 'cat a.js' })
    );

    expect(activity.commandIds.size).toBe(3);
    expect(activity.files.size).toBe(0);
  });

  it('counts the actions of grouped and ACP tool frames', () => {
    const activity = fold(
      { type: 'tool_group', content: [{ call_id: 'a' }, { call_id: 'b' }], at: 0, incoming: false },
      { type: 'acp_tool_call', content: { update: { tool_call_id: 'c' } }, at: 0, incoming: false }
    );

    expect(activity.actionIds.size).toBe(3);
  });

  it('adds up time between messages but not long silences or the wait for a new message', () => {
    const activity = fold(text(0, true), text(MINUTE), text(3 * MINUTE), text(60 * MINUTE), text(61 * MINUTE, true));

    expect(activity.workedMs).toBe(3 * MINUTE);
  });

  it('does not count the silence after a turn that ended', () => {
    const activity = fold(text(0, true), text(MINUTE));
    endMemberTurn(activity);
    foldMemberActivity(activity, text(3 * MINUTE));
    foldMemberActivity(activity, text(4 * MINUTE));

    expect(activity.workedMs).toBe(2 * MINUTE);
  });
});

describe('messageToActivitySource', () => {
  const message = { id: '1', conversation_id: 'c', type: 'text' as const, created_at: 5 };

  it('treats user and teammate messages as incoming', () => {
    expect(messageToActivitySource({ ...message, position: 'right', content: { content: '' } })?.incoming).toBe(true);
    expect(
      messageToActivitySource({ ...message, position: 'left', content: { content: '', teammateMessage: true } })
        ?.incoming
    ).toBe(true);
    expect(messageToActivitySource({ ...message, position: 'left', content: { content: '' } })?.incoming).toBe(false);
  });

  it('skips a message without a date', () => {
    expect(messageToActivitySource({ ...message, created_at: undefined, content: { content: '' } })).toBeNull();
  });
});
