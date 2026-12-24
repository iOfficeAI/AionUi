/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AcpPermissionRequest, PlanUpdate, ToolCallUpdate } from '@/common/types/platform/acpTypes';
import type { AcpAvailableCommand } from '@/common/chat/slash/types';
import type { IResponseMessage } from '../adapter/ipcBridge';
import { uuid } from '../utils';
import { sanitizeAcpToolCallContent, sanitizeAcpToolUpdate } from './acpToolCallOutput';

export { sanitizeAcpToolCallContent } from './acpToolCallOutput';

/**
 * 安全的路径拼接函数，兼容Windows和Mac
 * @param basePath 基础路径
 * @param relativePath 相对路径
 * @returns 拼接后的绝对路径
 */
export const joinPath = (basePath: string, relativePath: string): string => {
  // 标准化路径分隔符为 /
  const normalizePath = (path: string) => path.replace(/\\/g, '/');

  const base = normalizePath(basePath);
  const relative = normalizePath(relativePath);

  // 去掉base路径末尾的斜杠
  const cleanBase = base.replace(/\/+$/, '');

  // 处理相对路径中的 ./ 和 ../
  const parts = relative.split('/');
  const resultParts = [];

  for (const part of parts) {
    if (part === '.' || part === '') {
      continue; // 跳过 . 和空字符串
    } else if (part === '..') {
      // 处理上级目录
      if (resultParts.length > 0) {
        resultParts.pop(); // 移除最后一个部分
      }
    } else {
      resultParts.push(part);
    }
  }

  // 拼接路径
  const result = cleanBase + '/' + resultParts.join('/');

  // 确保路径格式正确
  return result.replace(/\/+/g, '/'); // 将多个连续的斜杠替换为单个
};

/**
 * @description 跟对话相关的消息类型申明 及相关处理
 */

type TMessageType =
  | 'text'
  | 'tips'
  | 'tool_call'
  | 'tool_group'
  | 'agent_status'
  | 'permission'
  | 'acp_permission'
  | 'ask'
  | 'acp_tool_call'
  | 'plan'
  | 'thinking'
  | 'available_commands'
  | 'acp_terminal_output';

interface IMessage<T extends TMessageType, Content extends Record<string, any>> {
  /**
   * 唯一ID
   */
  id: string;
  /**
   * 消息来源ID，
   */
  msg_id?: string;

  //消息会话ID
  conversation_id: string;
  /**
   * 消息类型
   */
  type: T;
  /**
   * 消息内容
   */
  content: Content;
  /**
   * 消息创建时间
   */
  created_at?: number;
  /**
   * 消息位置
   */
  position?: 'left' | 'right' | 'center' | 'pop';
  /**
   * 消息状态
   */
  status?: 'finish' | 'pending' | 'error' | 'work';
  /**
   * Hidden from UI display but persisted to DB and sent to agent.
   */
  hidden?: boolean;
  /**
   * Backend turn anchor (codex `Turn.id`) stamped on rows persisted while that
   * turn streamed. Presence means a mid-history fork can anchor at (or after)
   * this message; absent on legacy/copied rows, live-streamed frames (until
   * reload), and backends without turn-anchored forks.
   */
  backend_turn_id?: string;
}

export type CronMessageMeta = {
  source: 'cron';
  cron_job_id: string;
  cron_job_name: string;
  triggered_at: number;
};

export type IMessageText = IMessage<
  'text',
  {
    content: string;
    /** Backend explicitly replaced the accumulated text for this msg_id. */
    replace?: boolean;
    cronMeta?: CronMessageMeta;
    teammateMessage?: boolean;
    senderName?: string;
    senderAgentType?: string;
    /** Sender teammate's conversation id — lets the renderer resolve preset avatars via their conversation extras. */
    senderConversationId?: string;
  }
>;

export type AgentErrorOwnership = 'aionui' | 'user_agent' | 'user_llm_provider' | 'unknown_upstream';

export type AgentErrorResolutionKind =
  | 'retry'
  | 'wait_for_current_response'
  | 'start_new_session'
  | 'reconnect_agent'
  | 'check_agent_login'
  | 'check_agent_installation'
  | 'check_agent_version'
  | 'check_local_command'
  | 'check_provider_credentials'
  | 'check_provider_billing'
  | 'check_provider_base_url'
  | 'change_model'
  | 'reduce_context'
  | 'send_feedback';

export type AgentErrorResolutionTarget = 'provider_settings' | 'agent_settings' | 'new_conversation' | 'feedback';

export type AgentErrorResolution = {
  kind: AgentErrorResolutionKind;
  target?: AgentErrorResolutionTarget;
};

/** Redacted, size-bounded summary of the original error, for telemetry only. */
export type AgentStreamRawErrorSummary = {
  name?: string;
  message?: string;
  code?: string;
  status?: number;
  stack?: string;
};

export type AgentStreamErrorInfo = {
  message: string;
  code?: string;
  ownership?: AgentErrorOwnership;
  detail?: string;
  workspacePath?: string;
  retryable?: boolean;
  feedback_recommended?: boolean;
  resolution?: AgentErrorResolution;
  /**
   * Diagnostic summary of the original underlying error, preserved on
   * unclassified ("internal") failures so they can be located in telemetry.
   * Redacted of secrets/PII before it reaches here.
   */
  rawError?: AgentStreamRawErrorSummary;
};

export type IMessageTips = IMessage<
  'tips',
  {
    content: string;
    type: 'error' | 'info' | 'success' | 'warning';
    code?: string;
    params?: Record<string, unknown>;
    error?: AgentStreamErrorInfo;
    /** Stable identity for a tip that supersedes its predecessor — see the
     *  `supersedes_key` handling in `transformMessage`. */
    supersedes_key?: string;
  }
>;

export const isErrorTipMessage = (message: IResponseMessage): boolean => {
  if (message.type !== 'tips' || !message.data || typeof message.data !== 'object') {
    return false;
  }

  const tipData = message.data as { type?: unknown };
  return tipData.type === 'error';
};

export type IMessageToolCall = IMessage<
  'tool_call',
  {
    call_id: string;
    name: string;
    args: Record<string, any>;
    error?: string;
    status?: 'running' | 'completed' | 'error';
    input?: Record<string, any>;
    output?: string;
    description?: string;
  }
>;

type IMessageToolGroupConfirmationDetailsBase<Type, Extra extends Record<string, any>> = {
  type: Type;
  title: string;
} & Extra;

export type IMessageToolGroup = IMessage<
  'tool_group',
  Array<{
    call_id: string;
    description: string;
    name: string;
    render_output_as_markdown: boolean;
    result_display?:
      | string
      | {
          file_diff: string;
          file_name: string;
        }
      | {
          img_url: string;
          relative_path: string;
        };
    status: 'Executing' | 'Success' | 'Error' | 'Canceled' | 'Pending' | 'Confirming';
    confirmationDetails?:
      | IMessageToolGroupConfirmationDetailsBase<
          'edit',
          {
            file_name: string;
            file_diff: string;
            isModifying?: boolean;
          }
        >
      | IMessageToolGroupConfirmationDetailsBase<
          'exec',
          {
            rootCommand: string;
            command: string;
          }
        >
      | IMessageToolGroupConfirmationDetailsBase<
          'info',
          {
            urls?: string[];
            prompt: string;
          }
        >
      | IMessageToolGroupConfirmationDetailsBase<
          'mcp',
          {
            tool_name: string;
            tool_display_name: string;
            server_name: string;
          }
        >;
  }>
>;

// Unified agent status message type for all ACP-based agents (Claude, Qwen, Codex, etc.)
export type IMessageAgentStatus = IMessage<
  'agent_status',
  {
    backend: string; // Agent identifier: 'claude', 'qwen', 'codex', 'remote', etc.
    status: 'connecting' | 'connected' | 'authenticated' | 'session_active' | 'error';
    /** Display name for the agent (e.g. extension-contributed adapter name) / Agent 显示名称 */
    agent_name?: string;
    // Optional legacy fields for backward compatibility
    session_id?: string;
    is_connected?: boolean;
    has_active_session?: boolean;
  }
>;

export type IMessageAcpPermission = IMessage<'acp_permission', AcpPermissionRequest>;

/** One structured question inside an `ask` frame (claude AskUserQuestion shape;
 *  qwen/grok converged on the same layout — cross-vendor contract). */
export interface IAskQuestion {
  question: string;
  header?: string;
  /** The ws relay snake_cases every key (normalize_keys_to_snake_case), so the
   *  wire spelling is multi_select; multiSelect kept for direct payloads. */
  multiSelect?: boolean;
  multi_select?: boolean;
  options: Array<{ label: string; description?: string }>;
}

/** Structured question card (AgentStreamEvent::Ask, wire tag `ask`). Answered via
 *  confirmMessage with `{answers:[{question, labels[]}]}` or `{ask_decline:true}`;
 *  call_id = request_id (the claude control correlation key). */
export type IMessageAsk = IMessage<
  'ask',
  {
    session_id: string;
    request_id: string;
    questions: IAskQuestion[];
  }
>;

export type IMessagePermission = IMessage<'permission', IConfirmation>;

export type IMessageAcpToolCall = IMessage<'acp_tool_call', ToolCallUpdate>;

/** Live snapshot of a client-hosted terminal (ACP terminal/*). Stream-only —
 * never persisted; the card disappears on conversation reload. */
export interface AcpTerminalOutputContent {
  terminal_id: string;
  command: string;
  /** Cumulative output (backend sends the full buffer each frame). */
  output: string;
  truncated: boolean;
  exit_status?: { exit_code?: number | null; signaled?: boolean } | null;
}

export type IMessageAcpTerminalOutput = IMessage<'acp_terminal_output', AcpTerminalOutputContent>;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Merge two plain-object trees, later values winning. Keys only present in the
 * earlier tree survive, which is what keeps live tool-call updates sticky.
 */
const mergePlainRecords = (existing: unknown, incoming: unknown): unknown => {
  if (!isPlainRecord(existing) || !isPlainRecord(incoming)) return incoming;
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(incoming)) {
    merged[key] =
      isPlainRecord(value) && isPlainRecord(existing[key]) ? mergePlainRecords(existing[key], value) : value;
  }
  return merged;
};

export const mergeAcpToolCallContent = (
  existing: IMessageAcpToolCall['content'],
  incoming: IMessageAcpToolCall['content']
): IMessageAcpToolCall['content'] => {
  const update = { ...existing.update, ...incoming.update };
  // MCP App bindings are sticky: the adapter re-sends `ui` on the final
  // (completed) update without `_meta.claudeCode.toolResponse`, and a shallow
  // replace would drop the tool result the view renders from.
  if (isPlainRecord(existing.update?.ui) && isPlainRecord(incoming.update?.ui)) {
    update.ui = mergePlainRecords(existing.update.ui, incoming.update.ui) as typeof update.ui;
  }
  return {
    ...existing,
    ...incoming,
    update: sanitizeAcpToolUpdate(update),
  };
};

export const isTextContentReplacement = (content: IMessageText['content'] | undefined): boolean =>
  content?.replace === true;

export const mergeTextMessageContent = (
  existing: IMessageText['content'],
  incoming: IMessageText['content']
): IMessageText['content'] => {
  const { replace: _existingReplace, ...existingRest } = existing;
  const { replace: incomingReplace, ...incomingRest } = incoming;

  return {
    ...existingRest,
    ...incomingRest,
    content: incomingReplace ? incoming.content : existing.content + incoming.content,
    ...(incomingReplace ? { replace: true } : {}),
  };
};

export const preferTextMessageVersion = (primary: IMessageText, secondary: IMessageText): IMessageText => {
  const primaryIsReplace = isTextContentReplacement(primary.content);
  const secondaryIsReplace = isTextContentReplacement(secondary.content);

  if (primaryIsReplace !== secondaryIsReplace) {
    return primaryIsReplace ? primary : secondary;
  }

  return secondary.content.content.length > primary.content.content.length ? secondary : primary;
};

export type IMessagePlan = IMessage<
  'plan',
  {
    session_id: string;
    entries: PlanUpdate['update']['entries'];
    /**
     * The turn this snapshot belongs to. The plan bar only renders while that
     * turn is still running, so a finished turn's checklist cannot linger over
     * the next one. Absent on rows written before this field existed.
     */
    turn_id?: string;
  }
>;

export type IMessageThinking = IMessage<
  'thinking',
  {
    content: string;
    subject?: string;
    duration?: number;
    status: 'thinking' | 'done';
  }
>;

// Available commands from ACP agents (Claude, etc.)
export type AvailableCommand = AcpAvailableCommand;

export type IMessageAvailableCommands = IMessage<
  'available_commands',
  {
    commands: AvailableCommand[];
  }
>;

// eslint-disable-next-line max-len
export type TMessage =
  | IMessageText
  | IMessageTips
  | IMessageToolCall
  | IMessageToolGroup
  | IMessageAgentStatus
  | IMessagePermission
  | IMessageAcpPermission
  | IMessageAsk
  | IMessageAcpToolCall
  | IMessagePlan
  | IMessageThinking
  | IMessageAvailableCommands
  | IMessageAcpTerminalOutput;

// 统一所有需要用户交互的用户类型
export interface IConfirmation<Option extends any = any> {
  title?: string;
  id: string;
  action?: string;
  description: string;
  call_id: string;
  options: Array<{
    label: string;
    value: Option;
    params?: Record<string, string>; // Translation interpolation parameters
  }>;
  /** AskUserQuestion recovery: the bare questions[] payload — when present the
   *  recovery path rebuilds the real question card instead of a permission card. */
  questions?: IAskQuestion[];
  /**
   * Command type for exec confirmations (e.g., 'curl', 'npm', 'git')
   * Used for "always allow" permission memory
   */
  command_type?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type RawTextMessageContent = {
  content?: unknown;
  replace?: unknown;
  cronMeta?: unknown;
  teammateMessage?: unknown;
  teammate_message?: unknown;
  senderName?: unknown;
  sender_name?: unknown;
  from_name?: unknown;
  senderAgentType?: unknown;
  sender_backend?: unknown;
  senderBackend?: unknown;
  senderConversationId?: unknown;
  sender_conversation_id?: unknown;
  senderConversationID?: unknown;
};

type NormalizeTextMessageContentOptions = {
  replace?: boolean;
};

const isCronMessageMeta = (value: unknown): value is CronMessageMeta =>
  isObject(value) &&
  value.source === 'cron' &&
  typeof value.cron_job_id === 'string' &&
  typeof value.cron_job_name === 'string' &&
  typeof value.triggered_at === 'number';

const firstStringField = (
  data: RawTextMessageContent,
  keys: Array<keyof RawTextMessageContent>
): string | undefined => {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return undefined;
};

const normalizeTextMessageContentObject = (
  data: RawTextMessageContent,
  options?: NormalizeTextMessageContentOptions
): IMessageText['content'] => {
  const content = typeof data.content === 'string' ? data.content : String(data.content ?? '');
  const senderName = firstStringField(data, ['senderName', 'sender_name', 'from_name']);
  const senderAgentType = firstStringField(data, ['senderAgentType', 'sender_backend', 'senderBackend']);
  const senderConversationId = firstStringField(data, [
    'senderConversationId',
    'sender_conversation_id',
    'senderConversationID',
  ]);
  const cronMeta = isCronMessageMeta(data.cronMeta) ? data.cronMeta : undefined;
  const replace = options?.replace === true || data.replace === true;
  const teammateMessage = Boolean(data.teammateMessage) || Boolean(data.teammate_message);

  return {
    content,
    ...(replace ? { replace: true } : {}),
    ...(cronMeta ? { cronMeta } : {}),
    ...(teammateMessage ? { teammateMessage: true } : {}),
    ...(senderName ? { senderName } : {}),
    ...(senderAgentType ? { senderAgentType } : {}),
    ...(senderConversationId ? { senderConversationId } : {}),
  };
};

export const normalizeTextMessageContent = (
  raw: unknown,
  options?: NormalizeTextMessageContentOptions
): IMessageText['content'] => {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (isObject(parsed)) {
        return normalizeTextMessageContentObject(parsed as RawTextMessageContent, options);
      }
    } catch {
      // Plain text is the common streaming shape.
    }

    return {
      content: raw,
      ...(options?.replace === true ? { replace: true } : {}),
    };
  }

  if (isObject(raw)) {
    return normalizeTextMessageContentObject(raw as RawTextMessageContent, options);
  }

  return {
    content: String(raw ?? ''),
    ...(options?.replace === true ? { replace: true } : {}),
  };
};

const AGENT_ERROR_OWNERSHIPS = new Set<AgentErrorOwnership>([
  'aionui',
  'user_agent',
  'user_llm_provider',
  'unknown_upstream',
]);

const AGENT_ERROR_RESOLUTION_KINDS = new Set<AgentErrorResolutionKind>([
  'retry',
  'wait_for_current_response',
  'start_new_session',
  'reconnect_agent',
  'check_agent_login',
  'check_agent_installation',
  'check_agent_version',
  'check_local_command',
  'check_provider_credentials',
  'check_provider_billing',
  'check_provider_base_url',
  'change_model',
  'reduce_context',
  'send_feedback',
]);

const AGENT_ERROR_RESOLUTION_TARGETS = new Set<AgentErrorResolutionTarget>([
  'provider_settings',
  'agent_settings',
  'new_conversation',
  'feedback',
]);

export const normalizeAgentErrorResolution = (value: unknown): AgentErrorResolution | undefined => {
  if (!isObject(value) || typeof value.kind !== 'string') {
    return undefined;
  }

  if (!AGENT_ERROR_RESOLUTION_KINDS.has(value.kind as AgentErrorResolutionKind)) {
    return undefined;
  }

  const target =
    typeof value.target === 'string' && AGENT_ERROR_RESOLUTION_TARGETS.has(value.target as AgentErrorResolutionTarget)
      ? (value.target as AgentErrorResolutionTarget)
      : undefined;

  return {
    kind: value.kind as AgentErrorResolutionKind,
    ...(target ? { target } : {}),
  };
};

const normalizeRawErrorSummary = (value: unknown): AgentStreamRawErrorSummary | undefined => {
  if (!isObject(value)) return undefined;

  const name = typeof value.name === 'string' ? value.name : undefined;
  const message = typeof value.message === 'string' ? value.message : undefined;
  const code = typeof value.code === 'string' ? value.code : undefined;
  const status = typeof value.status === 'number' && Number.isFinite(value.status) ? value.status : undefined;
  const stack = typeof value.stack === 'string' ? value.stack : undefined;

  if (
    name === undefined &&
    message === undefined &&
    code === undefined &&
    status === undefined &&
    stack === undefined
  ) {
    return undefined;
  }

  return {
    ...(name !== undefined ? { name } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(stack !== undefined ? { stack } : {}),
  };
};

export const normalizeAgentStreamError = (value: unknown): AgentStreamErrorInfo | undefined => {
  if (!isObject(value) || typeof value.message !== 'string') {
    return undefined;
  }

  const code = typeof value.code === 'string' ? value.code : undefined;
  const ownership =
    typeof value.ownership === 'string' && AGENT_ERROR_OWNERSHIPS.has(value.ownership as AgentErrorOwnership)
      ? (value.ownership as AgentErrorOwnership)
      : undefined;
  const detail = typeof value.detail === 'string' ? value.detail : undefined;
  const workspacePath = typeof value.workspacePath === 'string' ? value.workspacePath : undefined;
  const retryable = typeof value.retryable === 'boolean' ? value.retryable : undefined;
  const feedback_recommended = typeof value.feedback_recommended === 'boolean' ? value.feedback_recommended : undefined;
  const resolution = normalizeAgentErrorResolution(value.resolution);
  const rawError = normalizeRawErrorSummary(value.rawError);

  if (
    !code &&
    !ownership &&
    !detail &&
    !workspacePath &&
    retryable === undefined &&
    feedback_recommended === undefined &&
    !resolution &&
    !rawError
  ) {
    return undefined;
  }

  return {
    message: value.message,
    ...(code ? { code } : {}),
    ...(ownership ? { ownership } : {}),
    ...(detail ? { detail } : {}),
    ...(workspacePath ? { workspacePath } : {}),
    ...(retryable !== undefined ? { retryable } : {}),
    ...(feedback_recommended !== undefined ? { feedback_recommended } : {}),
    ...(resolution ? { resolution } : {}),
    ...(rawError ? { rawError } : {}),
  };
};

/**
 * @description 将后端返回的消息转换为前端消息
 * */
const isChatMessagePosition = (value: unknown): value is NonNullable<TMessage['position']> =>
  value === 'left' || value === 'right' || value === 'center' || value === 'pop';

const isChatMessageStatus = (value: unknown): value is NonNullable<TMessage['status']> =>
  value === 'finish' || value === 'pending' || value === 'error' || value === 'work';

const transformMessageInner = (message: IResponseMessage): TMessage | undefined => {
  const created_at = message.created_at ?? Date.now();
  switch (message.type) {
    case 'error': {
      const errorData = message.data;
      const structuredError = normalizeAgentStreamError(errorData);
      const errorText =
        typeof errorData === 'string'
          ? errorData
          : ((errorData as { message?: string })?.message ?? JSON.stringify(errorData));
      return {
        id: uuid(),
        type: 'tips',
        msg_id: message.msg_id,
        position: 'center',
        conversation_id: message.conversation_id,
        created_at,
        content: {
          content: errorText,
          type: 'error',
          ...(structuredError ? { error: structuredError } : {}),
        },
      };
    }
    case 'tips': {
      const data = message.data as {
        content: string;
        type?: 'error' | 'info' | 'success' | 'warning';
        code?: unknown;
        params?: unknown;
        error?: unknown;
        supersedes_key?: unknown;
      };
      const tipType = data.type ?? 'warning';
      const tipCode = typeof data.code === 'string' ? data.code : undefined;
      const tipParams = isObject(data.params) ? data.params : undefined;
      // A progress-style tip restates the same fact with a new number (codex
      // retries: "Reconnecting... 1/5", then 2/5 …). Deriving the message id
      // from the key makes each update REPLACE its predecessor in the list
      // instead of appending, so the user watches one card count up rather
      // than collecting ten near-identical ones. Tips without a key keep a
      // fresh uuid and are appended as before.
      const supersedesKey =
        typeof data.supersedes_key === 'string' && data.supersedes_key ? data.supersedes_key : undefined;
      const structuredError =
        tipType === 'error'
          ? (normalizeAgentStreamError(data.error) ?? normalizeAgentStreamError({ ...data, message: data.content }))
          : undefined;
      return {
        id: supersedesKey ? `tip:${supersedesKey}` : uuid(),
        type: 'tips',
        msg_id: message.msg_id,
        position: 'center',
        conversation_id: message.conversation_id,
        created_at,
        content: {
          content: data.content,
          type: tipType,
          ...(tipCode ? { code: tipCode } : {}),
          ...(tipParams ? { params: tipParams } : {}),
          ...(structuredError ? { error: structuredError } : {}),
          ...(supersedesKey ? { supersedes_key: supersedesKey } : {}),
        },
      };
    }
    case 'text':
    case 'content':
    case 'user_content': {
      const data = message.data;
      const position = isChatMessagePosition(message.position)
        ? message.position
        : message.type === 'user_content'
          ? 'right'
          : 'left';
      const status = isChatMessageStatus(message.status) ? message.status : undefined;
      return {
        id: uuid(),
        type: 'text',
        msg_id: message.msg_id,
        position,
        ...(status ? { status } : {}),
        conversation_id: message.conversation_id,
        created_at,
        content: normalizeTextMessageContent(data, {
          replace: message.replace === true,
        }),
        ...(message.hidden && { hidden: true }),
      };
    }
    case 'tool_call': {
      return {
        id: uuid(),
        type: 'tool_call',
        msg_id: message.msg_id,
        conversation_id: message.conversation_id,
        position: 'left',
        created_at,
        content: message.data as any,
      };
    }
    case 'tool_group': {
      return {
        type: 'tool_group',
        id: uuid(),
        msg_id: message.msg_id,
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'agent_status': {
      return {
        id: uuid(),
        type: 'agent_status',
        msg_id: message.msg_id,
        position: 'center',
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'permission': {
      return {
        id: uuid(),
        type: 'permission',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'ask': {
      return {
        id: uuid(),
        type: 'ask',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'acp_permission': {
      return {
        id: uuid(),
        type: 'acp_permission',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'acp_terminal_output': {
      const terminal = message.data as any;
      return {
        // Deterministic id per terminal: every frame of a turn shares one
        // msg_id, so a uuid per frame would stack cards and the msg_id
        // fallback merge would collapse two terminals into one.
        id: `term:${message.msg_id}:${terminal?.terminal_id ?? ''}`,
        type: 'acp_terminal_output',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: terminal,
      };
    }
    case 'acp_tool_call': {
      return {
        id: uuid(),
        type: 'acp_tool_call',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: message.data as any,
      };
    }
    case 'plan': {
      return {
        // Deterministic and matching the persisted row's primary key
        // (`plan:{msg_id}`): a uuid per frame remounted the card on every
        // update, and made the live frame impossible to dedupe against the
        // history row on reload.
        id: `plan:${message.msg_id}`,
        type: 'plan',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: {
          ...(message.data as Record<string, unknown>),
          // The envelope carries the turn id; the persisted row carries it inside
          // content. Copying it here makes the live frame and the DB row agree,
          // so the plan bar can gate on the running turn either way.
          ...(message.turn_id ? { turn_id: message.turn_id } : {}),
        } as IMessagePlan['content'],
      };
    }
    case 'thinking': {
      const data = message.data as {
        content: string;
        subject?: string;
        duration?: number;
        duration_ms?: number;
        status: 'thinking' | 'done';
      };
      return {
        id: uuid(),
        type: 'thinking',
        msg_id: message.msg_id,
        position: 'left',
        conversation_id: message.conversation_id,
        created_at,
        content: {
          content: data.content,
          subject: data.subject,
          duration: data.duration ?? data.duration_ms,
          status: data.status,
        },
      };
    }
    // Disabled: available_commands messages are too noisy and distracting in the chat UI
    case 'available_commands':
      return undefined;
    case 'start':
    case 'finish':
    case 'thought':
    case 'skill_suggest':
    case 'cron_trigger':
    case 'info': // Stream retry notifications and similar transient agent updates
    case 'system': // Cron system responses, ignored
    case 'acp_model_info': // Model info updates, handled by AcpModelSelector
    case 'acp_config_option': // Config-options catalog updates, handled by useAcpConfigOptions
    case 'codex_model_info': // Legacy Codex model info updates
    case 'acp_context_usage': // Context usage updates, handled by AcpSendBox
    case 'request_trace': // Request trace events, logged to F12 console (not persisted)
      return undefined;
    default: {
      console.warn(
        `[transformMessage] Unsupported message type '${message.type}'. All non-standard message types should be pre-processed by respective AgentManagers.`
      );
      return undefined;
    }
  }
};

/**
 * @description 将消息合并到消息列表中
 * */
export const composeMessage = (
  message: TMessage | undefined,
  list: TMessage[] | undefined,
  messageHandler: (type: 'update' | 'insert', message: TMessage) => void = () => {}
): TMessage[] => {
  if (!message) return list || [];
  const normalizedMessage =
    message.type === 'acp_tool_call'
      ? ({ ...message, content: sanitizeAcpToolCallContent(message.content) } as TMessage)
      : message;
  if (!list?.length) {
    messageHandler('insert', normalizedMessage);
    return [normalizedMessage];
  }
  const last = list[list.length - 1];

  const updateMessage = (index: number, message: TMessage, change = true) => {
    message.id = list[index].id;
    list[index] = message;
    if (change) messageHandler('update', message);
    return list.slice();
  };
  const pushMessage = (message: TMessage) => {
    list.push(message);
    messageHandler('insert', message);
    return list.slice();
  };

  // A superseding tip replaces its predecessor wherever it already sits in the
  // list, rather than being appended: codex reports a stalled turn as a series
  // of attempts ("Reconnecting... 1/5", then 2/5 …), and appending each one
  // buried the conversation under near-identical cards. Matching on the key —
  // not on list position — keeps working when other messages arrive in between.
  if (message.type === 'tips' && message.content?.supersedes_key) {
    const key = message.content.supersedes_key;
    const existing = list.findIndex((item) => item.type === 'tips' && item.content?.supersedes_key === key);
    if (existing >= 0) return updateMessage(existing, message);
    return pushMessage(message);
  }

  if (message.type === 'tool_group') {
    const remainingToolsMap = new Map(message.content.map((t) => [t.call_id, t] as const));
    if (remainingToolsMap.size === 0) return list;

    const updatesToReport: TMessage[] = [];

    const updatedList = list.map((existingMessage) => {
      if (existingMessage.type !== 'tool_group') return existingMessage;
      if (!existingMessage.content.length) return existingMessage;

      let didMergeIntoThisMessage = false;
      const new_content = existingMessage.content.map((tool) => {
        const newToolData = remainingToolsMap.get(tool.call_id);
        if (!newToolData) return tool;
        didMergeIntoThisMessage = true;
        remainingToolsMap.delete(tool.call_id);
        // Create new object instead of mutating original
        return { ...tool, ...newToolData };
      });

      if (!didMergeIntoThisMessage) return existingMessage;
      const updatedMessage = { ...existingMessage, content: new_content } as TMessage;
      updatesToReport.push(updatedMessage);
      return updatedMessage;
    });

    const didUpdateExisting = updatesToReport.length > 0;
    for (const updatedMessage of updatesToReport) {
      messageHandler('update', updatedMessage);
    }

    const baseList = didUpdateExisting ? updatedList : list;

    // If there are new tool calls, append them as a new tool_group message (without mutating inputs)
    if (remainingToolsMap.size > 0) {
      const newTools = Array.from(remainingToolsMap.values());
      const insertMessage = { ...message, content: newTools } as TMessage;
      messageHandler('insert', insertMessage);
      return baseList.concat(insertMessage);
    }
    // No new tools appended; return a new list only if something was updated
    return didUpdateExisting ? baseList : list;
  }

  // Handle Gemini tool_call message merging
  if (message.type === 'tool_call') {
    for (let i = 0, len = list.length; i < len; i++) {
      const msg = list[i];
      if (msg.type === 'tool_call' && msg.content.call_id === message.content.call_id) {
        // Create new object instead of mutating original
        return updateMessage(i, { ...msg, content: { ...msg.content, ...message.content } });
      }
    }
    // If no existing tool call found, add new one
    return pushMessage(message);
  }

  // Handle acp_tool_call message merging
  if (message.type === 'acp_tool_call') {
    for (let i = 0, len = list.length; i < len; i++) {
      const msg = list[i];
      if (msg.type === 'acp_tool_call' && msg.content.update?.tool_call_id === message.content.update?.tool_call_id) {
        // Create new object instead of mutating original
        const merged = mergeAcpToolCallContent(msg.content, message.content);
        return updateMessage(i, { ...msg, content: merged });
      }
    }
    // If no existing tool call found, add new one
    return pushMessage(normalizedMessage);
  }

  // Handle thinking message merging — only merge contiguous streaming chunks
  if (message.type === 'thinking') {
    if (message.content.status === 'done') {
      for (let i = list.length - 1; i >= 0; i--) {
        const msg = list[i];
        if (msg.type !== 'thinking' || msg.msg_id !== message.msg_id) continue;

        const merged = {
          ...msg.content,
          status: 'done' as const,
          duration: message.content.duration,
          subject: message.content.subject || msg.content.subject,
        };
        return updateMessage(i, { ...msg, content: merged });
      }
    }

    if (last.type === 'thinking' && last.msg_id === message.msg_id) {
      // Otherwise append content
      const merged = {
        ...last.content,
        content: last.content.content + message.content.content,
        subject: message.content.subject || last.content.subject,
      };
      return updateMessage(list.length - 1, { ...last, content: merged });
    }
    return pushMessage(message);
  }

  if (last.msg_id !== message.msg_id || last.type !== message.type) {
    return pushMessage(message);
  }
  if (message.type === 'text' && last.type === 'text') {
    message.content = mergeTextMessageContent(last.content, message.content);
  }
  return updateMessage(list.length - 1, Object.assign({}, last, message));
};

export const handleImageGenerationWithWorkspace = (message: TMessage, workspace: string): TMessage => {
  // 只处理text类型的消息
  if (message.type !== 'text') {
    return message;
  }

  // 深拷贝消息以避免修改原始对象
  const processedMessage = {
    ...message,
    content: {
      ...message.content,
      content: message.content.content.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, imagePath) => {
        // 如果是绝对路径、http链接或data URL，保持不变
        if (
          imagePath.startsWith('http') ||
          imagePath.startsWith('data:') ||
          imagePath.startsWith('/') ||
          imagePath.startsWith('file:') ||
          imagePath.startsWith('\\') ||
          /^[A-Za-z]:/.test(imagePath)
        ) {
          return match;
        }
        // 如果是相对路径，与workspace拼接
        const absolutePath = joinPath(workspace, imagePath);
        return `![${alt}](${encodeURI(absolutePath)})`;
      }),
    },
  };

  return processedMessage;
};

export const transformMessage = (message: IResponseMessage): TMessage | undefined => {
  const transformed = transformMessageInner(message);
  // Stamp the backend turn anchor so live-streamed messages gate the fork
  // entry exactly like history-loaded rows (see isForkEnabled).
  if (transformed && message.backend_turn_id) {
    transformed.backend_turn_id = message.backend_turn_id;
  }
  return transformed;
};
