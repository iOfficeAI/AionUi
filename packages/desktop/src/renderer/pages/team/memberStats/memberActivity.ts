import type { TMessage } from '@/common/chat/chatLib';

/** A longer silence is idle time, not work. */
const MAX_WORK_GAP_MS = 5 * 60_000;

/**
 * Input keys naming the file (Claude `Read`, Antigravity `read_file`) or the
 * command. Stored messages keep the tool's own spelling; streamed frames have
 * every key converted to snake_case.
 */
const READ_TOOL_PATH_KEYS = ['file_path', 'Path', 'path'];
const COMMAND_KEYS = ['command', 'CommandLine', 'command_line'];

/** The part of a message, stored or streamed, that the counters need. */
export type ActivitySource = {
  type: string;
  content: unknown;
  at: number;
  /** Sent to the member rather than produced by it. */
  incoming: boolean;
};

export type MemberActivity = {
  actionIds: Set<string>;
  commandIds: Set<string>;
  files: Set<string>;
  workedMs: number;
  lastAt: number | null;
  /** The last turn is known to be over: the silence that follows is not work. */
  turnEnded: boolean;
};

export const emptyMemberActivity = (): MemberActivity => ({
  actionIds: new Set(),
  commandIds: new Set(),
  files: new Set(),
  workedMs: 0,
  lastAt: null,
  turnEnded: false,
});

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const firstString = (record: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
};

const isReadTool = (name: unknown): boolean => {
  if (typeof name !== 'string') return false;
  return name === 'read_file' || name === 'Read' || name.startsWith('Read ');
};

/**
 * Fold one message into a member's counters, in place.
 *
 * Tool frames repeat as their status changes, so actions are keyed by call id.
 * Working time is an estimate: the backend stores no turn duration, so it is
 * the time between consecutive messages, leaving out long silences and the wait
 * before an incoming message.
 */
export function foldMemberActivity(activity: MemberActivity, source: ActivitySource): void {
  if (activity.lastAt === null || source.at > activity.lastAt) {
    const gap = activity.lastAt === null ? 0 : source.at - activity.lastAt;
    if (!source.incoming && !activity.turnEnded && gap <= MAX_WORK_GAP_MS) activity.workedMs += gap;
    activity.lastAt = source.at;
  }
  activity.turnEnded = false;

  if (source.type === 'tool_group') {
    for (const item of Array.isArray(source.content) ? source.content : []) {
      const { call_id } = asRecord(item);
      if (typeof call_id === 'string' && call_id) activity.actionIds.add(call_id);
    }
    return;
  }
  if (source.type === 'acp_tool_call') {
    const { tool_call_id } = asRecord(asRecord(source.content).update);
    if (typeof tool_call_id === 'string' && tool_call_id) activity.actionIds.add(tool_call_id);
    return;
  }
  if (source.type !== 'tool_call') return;

  const content = asRecord(source.content);
  if (typeof content.call_id !== 'string' || !content.call_id) return;
  activity.actionIds.add(content.call_id);
  const input = { ...asRecord(content.args), ...asRecord(content.input) };
  if (firstString(input, COMMAND_KEYS)) activity.commandIds.add(content.call_id);
  const path = isReadTool(content.name) ? firstString(input, READ_TOOL_PATH_KEYS) : undefined;
  // Windows paths come with either separator and any letter case for one file.
  if (path) activity.files.add(path.replace(/\\/g, '/').toLowerCase());
}

/** Mark the member's turn as over. */
export function endMemberTurn(activity: MemberActivity): void {
  activity.turnEnded = true;
}

const isIncoming = (message: TMessage): boolean =>
  message.position === 'right' || (message.type === 'text' && Boolean(message.content.teammateMessage));

export const messageToActivitySource = (message: TMessage): ActivitySource | null =>
  message.created_at === undefined
    ? null
    : {
        type: message.type,
        content: message.content,
        at: message.created_at,
        incoming: isIncoming(message),
      };
