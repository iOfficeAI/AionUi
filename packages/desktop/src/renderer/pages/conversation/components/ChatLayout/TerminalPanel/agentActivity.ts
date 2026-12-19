/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IResponseMessage } from '@/common/adapter/ipcBridge';
import type {
  AcpTerminalOutputContent,
  IMessageAcpToolCall,
  IMessageToolCall,
  IMessageToolGroup,
  TMessage,
} from '@/common/chat/chatLib';

export type AgentCommandStatus = 'pending' | 'running' | 'completed' | 'failed' | 'canceled';

export type AgentCommandEntry = {
  id: string;
  command: string;
  output: string;
  status: AgentCommandStatus;
  exitCode?: number | null;
  source: 'tool' | 'terminal';
  updatedAt: number;
  truncated?: boolean;
};

const SHELL_TOOL_PATTERN =
  /(?:^|[_-])(bash|shell|terminal|exec|execute|run_command|run_shell|shell_command|bash_command)(?:$|[_-])/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isShellToolName = (name: string | undefined): boolean => {
  if (!name) return false;
  const trimmed = name.trim();
  if (SHELL_TOOL_PATTERN.test(trimmed)) return true;
  return /^(?:sh|zsh|fish|pwsh|powershell|cmd|command)$/i.test(trimmed);
};

const pickCommandString = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .join(' ')
      .trim();
  }
  return '';
};

export const extractCommandFromRecord = (record: unknown): string => {
  if (!isRecord(record)) return '';
  for (const key of ['command', 'cmd', 'commandLine', 'command_line']) {
    const command = pickCommandString(record[key]);
    if (command) return command;
  }
  return '';
};

const firstString = (record: Record<string, unknown>, keys: string[]): string => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

const normalizeAcpStatus = (status: string | undefined): AgentCommandStatus => {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'failed':
    case 'error':
      return 'failed';
    case 'in_progress':
    case 'running':
      return 'running';
    case 'pending':
    default:
      return 'pending';
  }
};

const normalizeToolGroupStatus = (status: string | undefined): AgentCommandStatus => {
  switch (status) {
    case 'Success':
    case 'completed':
      return 'completed';
    case 'Error':
    case 'failed':
      return 'failed';
    case 'Canceled':
    case 'canceled':
      return 'canceled';
    case 'Executing':
    case 'Confirming':
    case 'running':
      return 'running';
    case 'Pending':
    case 'pending':
    default:
      return 'pending';
  }
};

const normalizeSimpleToolStatus = (status: string | undefined): AgentCommandStatus => {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'error':
    case 'failed':
      return 'failed';
    case 'running':
      return 'running';
    case 'canceled':
      return 'canceled';
    case 'pending':
    default:
      return 'pending';
  }
};

const extractAcpOutput = (update: Record<string, unknown>): string => {
  const parts: string[] = [];
  const contentItems = update.content;
  if (Array.isArray(contentItems)) {
    for (const item of contentItems) {
      if (!isRecord(item)) continue;
      if (item.type === 'content' && isRecord(item.content) && typeof item.content.text === 'string') {
        parts.push(item.content.text);
      }
    }
  }
  if (parts.length > 0) return parts.join('\n');

  const rawOutput = (update.rawOutput ?? update.raw_output) as unknown;
  if (isRecord(rawOutput)) {
    for (const key of ['output', 'result', 'text', 'stdout']) {
      if (typeof rawOutput[key] === 'string' && rawOutput[key]) {
        return rawOutput[key] as string;
      }
    }
  }
  return '';
};

type AcpToolContentCompat = IMessageAcpToolCall['content'] & {
  update?: IMessageAcpToolCall['content']['update'] & {
    raw_input?: Record<string, unknown>;
  };
};

const extractAcpToolEntry = (
  content: AcpToolContentCompat | undefined,
  fallbackId: string,
  updatedAt: number
): AgentCommandEntry | null => {
  const update = content?.update;
  if (!update) return null;
  const rawInput = update.rawInput ?? update.raw_input;
  const command =
    extractCommandFromRecord(rawInput) || firstString(update as unknown as Record<string, unknown>, ['command']);
  const isExecute = update.kind === 'execute' || Boolean(command);
  if (!isExecute) return null;

  const resolvedCommand = command || update.title || 'execute';
  const key = update.tool_call_id || fallbackId;
  return {
    id: `acp:${key}`,
    command: resolvedCommand,
    output: extractAcpOutput(update as unknown as Record<string, unknown>),
    status: normalizeAcpStatus(update.status),
    source: 'tool',
    updatedAt,
  };
};

const extractToolGroupEntries = (message: IMessageToolGroup): AgentCommandEntry[] => {
  if (!Array.isArray(message.content)) return [];
  const entries: AgentCommandEntry[] = [];
  const updatedAt = message.created_at ?? Date.now();

  message.content.forEach((item, index) => {
    if (!item) return;
    const confirmation = item.confirmationDetails;
    const isExec = confirmation?.type === 'exec';
    const shellLike = isExec || isShellToolName(item.name);
    if (!shellLike) return;

    let command = '';
    if (isExec && confirmation && confirmation.type === 'exec') {
      command = confirmation.command?.trim() ?? '';
    } else if (isRecord(item)) {
      const record = item as unknown as Record<string, unknown>;
      command = extractCommandFromRecord(record) || firstString(record, ['command']);
    }
    if (!command) {
      command = typeof item.description === 'string' ? item.description.trim() : '';
    }
    if (!command) command = item.name?.trim() || 'command';

    const output =
      typeof item.result_display === 'string'
        ? item.result_display
        : item.result_display === undefined || item.result_display === null
          ? ''
          : JSON.stringify(item.result_display);

    entries.push({
      id: `tool_group:${item.call_id || `${message.id}:${index}`}`,
      command,
      output,
      status: normalizeToolGroupStatus(item.status),
      source: 'tool',
      updatedAt,
    });
  });

  return entries;
};

const extractToolCallEntry = (message: IMessageToolCall): AgentCommandEntry | null => {
  const content = message.content;
  if (!content) return null;
  const commandFromArgs = extractCommandFromRecord(content.args);
  const commandFromInput = extractCommandFromRecord(content.input);
  const shellLike =
    isShellToolName(content.name) ||
    Boolean(content.args?.command) ||
    Boolean(content.input?.command) ||
    Boolean(commandFromArgs) ||
    Boolean(commandFromInput);
  if (!shellLike) return null;

  const command =
    commandFromArgs ||
    commandFromInput ||
    pickCommandString((content as unknown as Record<string, unknown>).command) ||
    content.description ||
    content.name ||
    'command';

  return {
    id: `tool_call:${content.call_id || message.id}`,
    command,
    output: typeof content.output === 'string' ? content.output : '',
    status: normalizeSimpleToolStatus(content.status),
    source: 'tool',
    updatedAt: message.created_at ?? Date.now(),
  };
};

const terminalStatusFromExit = (
  exit: AcpTerminalOutputContent['exit_status']
): { status: AgentCommandStatus; exitCode: number | null } => {
  if (!exit) return { status: 'running', exitCode: null };
  const exitCode = typeof exit.exit_code === 'number' ? exit.exit_code : null;
  if (exit.signaled) return { status: 'canceled', exitCode };
  if (exitCode === null) return { status: 'completed', exitCode };
  return { status: exitCode === 0 ? 'completed' : 'failed', exitCode };
};

const extractTerminalEntry = (content: AcpTerminalOutputContent, updatedAt: number): AgentCommandEntry | null => {
  if (!content?.terminal_id) return null;
  const { status, exitCode } = terminalStatusFromExit(content.exit_status);
  return {
    id: `terminal:${content.terminal_id}`,
    command: content.command || 'command',
    output: content.output ?? '',
    status,
    exitCode,
    source: 'terminal',
    updatedAt,
    truncated: Boolean(content.truncated),
  };
};

export const upsertAgentCommandEntry = (
  entries: AgentCommandEntry[],
  incoming: AgentCommandEntry
): AgentCommandEntry[] => {
  const index = entries.findIndex((entry) => entry.id === incoming.id);
  if (index === -1) return [...entries, incoming];

  const existing = entries[index];
  const next: AgentCommandEntry = {
    ...existing,
    ...incoming,
    command: incoming.command || existing.command,
    // Outputs are cumulative or grow over tool-update frames; keep the longer
    // snapshot so a late tool_update without content never truncates the log.
    output: incoming.output.length >= existing.output.length ? incoming.output : existing.output,
    status: incoming.updatedAt >= existing.updatedAt ? incoming.status : existing.status,
    exitCode: incoming.exitCode ?? existing.exitCode,
    truncated: incoming.truncated ?? existing.truncated,
  };
  const nextEntries = entries.slice();
  nextEntries[index] = next;
  return nextEntries;
};

export const mergeAgentCommandEntries = (
  base: AgentCommandEntry[],
  incoming: AgentCommandEntry[]
): AgentCommandEntry[] => {
  let merged = base;
  for (const entry of incoming) {
    merged = upsertAgentCommandEntry(merged, entry);
  }
  return merged;
};

export const extractAgentCommandsFromMessages = (messages: TMessage[]): AgentCommandEntry[] => {
  let entries: AgentCommandEntry[] = [];

  for (const message of messages) {
    if (!message) continue;
    const updatedAt = message.created_at ?? Date.now();
    if (message.type === 'acp_tool_call') {
      const entry = extractAcpToolEntry(message.content as AcpToolContentCompat, message.id, updatedAt);
      if (entry) entries = upsertAgentCommandEntry(entries, entry);
      continue;
    }
    if (message.type === 'tool_group') {
      for (const entry of extractToolGroupEntries(message as IMessageToolGroup)) {
        entries = upsertAgentCommandEntry(entries, entry);
      }
      continue;
    }
    if (message.type === 'tool_call') {
      const entry = extractToolCallEntry(message as IMessageToolCall);
      if (entry) entries = upsertAgentCommandEntry(entries, entry);
      continue;
    }
    if (message.type === 'acp_terminal_output') {
      const entry = extractTerminalEntry(message.content as AcpTerminalOutputContent, updatedAt);
      if (entry) entries = upsertAgentCommandEntry(entries, entry);
    }
  }

  return entries;
};

export const applyAgentStreamFrame = (entries: AgentCommandEntry[], frame: IResponseMessage): AgentCommandEntry[] => {
  const updatedAt = frame.created_at ?? Date.now();

  if (frame.type === 'acp_terminal_output') {
    const entry = extractTerminalEntry(frame.data as AcpTerminalOutputContent, updatedAt);
    return entry ? upsertAgentCommandEntry(entries, entry) : entries;
  }

  if (frame.type === 'acp_tool_call') {
    const entry = extractAcpToolEntry(
      frame.data as AcpToolContentCompat,
      `${frame.msg_id || 'frame'}:${updatedAt}`,
      updatedAt
    );
    return entry ? upsertAgentCommandEntry(entries, entry) : entries;
  }

  if (frame.type === 'tool_group') {
    const pseudo = {
      id: `live:${frame.msg_id || updatedAt}`,
      type: 'tool_group',
      conversation_id: frame.conversation_id,
      created_at: updatedAt,
      content: Array.isArray(frame.data) ? frame.data : [],
    } as IMessageToolGroup;
    let next = entries;
    for (const entry of extractToolGroupEntries(pseudo)) {
      next = upsertAgentCommandEntry(next, entry);
    }
    return next;
  }

  if (frame.type === 'tool_call') {
    const content =
      isRecord(frame.data) && 'content' in frame.data && isRecord(frame.data.content)
        ? (frame.data.content as IMessageToolCall['content'])
        : (frame.data as IMessageToolCall['content']);
    const pseudo = {
      id: `live:${frame.msg_id || updatedAt}`,
      type: 'tool_call',
      conversation_id: frame.conversation_id,
      created_at: updatedAt,
      content,
    } as IMessageToolCall;
    const entry = extractToolCallEntry(pseudo);
    return entry ? upsertAgentCommandEntry(entries, entry) : entries;
  }

  return entries;
};
