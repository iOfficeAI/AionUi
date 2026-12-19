/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { normalizeTextMessageContent } from '@/common/chat/chatLib';

export type TurnSpeechFrame = {
  type?: string;
  conversation_id?: string;
  turn_id?: string;
  msg_id?: string;
  position?: string;
  hidden?: boolean;
  replace?: boolean;
  data?: unknown;
  created_at?: number;
};

export type CompletedTurnSpeech = {
  conversationId: string;
  turnKey: string;
  texts: string[];
  startedAt: number;
};

type ConversationTurnBuffer = {
  order: string[];
  texts: Map<string, string>;
  startedAt: number;
  turnId?: string;
  lastWasText: boolean;
  segmentCounter: number;
};

// Frames that do not render a separate message and therefore must not split a
// streaming text message into segments.
const NON_BOUNDARY_TYPES = new Set([
  'acp_context_usage',
  'acp_model_info',
  'acp_config_option',
  'slash_commands_updated',
  'available_commands',
  'request_trace',
  'thought',
  'config_changed',
  'skill_suggest',
  'cron_trigger',
]);

/**
 * Collects assistant text frames from `message.stream` per conversation and
 * emits the turn's complete text segments when a `finish` frame arrives.
 *
 * The buffer is framework-free and pure (clock injected) so the auto-read policy
 * can be unit-tested without IPC or DOM.
 */
export class TurnSpeechBuffer {
  private buffers = new Map<string, ConversationTurnBuffer>();

  resetConversation(conversationId?: string): void {
    if (conversationId) {
      this.buffers.delete(conversationId);
      return;
    }
    this.buffers.clear();
  }

  onMessage(message: TurnSpeechFrame, now: number = Date.now()): CompletedTurnSpeech | null {
    const conversationId = message.conversation_id;
    if (!conversationId || message.hidden) return null;

    switch (message.type) {
      case 'start': {
        this.buffers.set(conversationId, {
          order: [],
          texts: new Map(),
          startedAt: message.created_at ?? now,
          turnId: message.turn_id,
          lastWasText: false,
          segmentCounter: 0,
        });
        return null;
      }
      case 'error': {
        this.buffers.delete(conversationId);
        return null;
      }
      case 'finish': {
        const buffer = this.buffers.get(conversationId);
        this.buffers.delete(conversationId);
        if (!buffer) return null;

        const texts = buffer.order
          .map((key) => buffer.texts.get(key) ?? '')
          .map((text) => text.trim())
          .filter((text) => text.length > 0);
        if (texts.length === 0) return null;

        const lastKey = buffer.order[buffer.order.length - 1] ?? '';
        const turnKey = [
          conversationId,
          message.turn_id || buffer.turnId || message.msg_id || lastKey || String(buffer.startedAt),
        ].join(':');

        return {
          conversationId,
          turnKey,
          texts,
          startedAt: buffer.startedAt,
        };
      }
      case 'text':
      case 'content': {
        if (message.position === 'right') return null;
        const normalized = normalizeTextMessageContent(message.data, { replace: message.replace === true });
        if (normalized.teammateMessage) return null;
        const chunk = normalized.content;
        if (!chunk) return null;

        let buffer = this.buffers.get(conversationId);
        if (!buffer) {
          buffer = {
            order: [],
            texts: new Map(),
            startedAt: message.created_at ?? now,
            turnId: message.turn_id,
            lastWasText: false,
            segmentCounter: 0,
          };
          this.buffers.set(conversationId, buffer);
        }
        if (!buffer.turnId && message.turn_id) buffer.turnId = message.turn_id;

        const baseKey = message.msg_id || 'turn';
        // ACP frames of one turn share msg_id; text after a tool/thinking card is
        // a new visual message, so give it its own segment key.
        const key =
          !buffer.lastWasText && buffer.texts.has(baseKey) ? `${baseKey}#${++buffer.segmentCounter}` : baseKey;
        if (!buffer.texts.has(key)) buffer.order.push(key);
        const previous = buffer.texts.get(key) ?? '';
        buffer.texts.set(key, normalized.replace ? chunk : previous + chunk);
        buffer.lastWasText = true;
        return null;
      }
      default: {
        if (message.type && !NON_BOUNDARY_TYPES.has(message.type)) {
          const buffer = this.buffers.get(conversationId);
          if (buffer) buffer.lastWasText = false;
        }
        return null;
      }
    }
  }
}

/** Select which turn texts to read for the configured speak mode. */
export const selectTextsToSpeak = (texts: string[], speakMode: 'final' | 'all'): string[] => {
  if (texts.length === 0) return [];
  if (speakMode === 'all') return texts;
  return [texts[texts.length - 1]];
};
