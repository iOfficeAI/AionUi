/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { Message } from '@arco-design/web-react';
import type { TextToSpeechConfig } from '@/common/types/provider/textToSpeech';
import { getCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import {
  TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT,
  TtsError,
  loadTextToSpeechConfig,
  speakText,
} from '@/renderer/services/speech/tts/TtsService';
import { getTextToSpeechErrorMessageKey } from '@/renderer/services/speech/tts/ttsConfig';
import {
  TurnSpeechBuffer,
  selectTextsToSpeak,
  type CompletedTurnSpeech,
  type TurnSpeechFrame,
} from '@/renderer/services/speech/tts/turnSpeechBuffer';

const MAX_REMEMBERED_TURNS = 200;
const ERROR_TOAST_THROTTLE_MS = 5000;

/**
 * Auto-read assistant replies aloud when a turn finishes. Mounted once in the
 * app Layout so it covers every conversation platform (ACP, aionrs, …) and
 * both desktop and WebUI, with turn-finish detection shared with the
 * notification pipeline.
 */
export const useAgentTextToSpeech = (): void => {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    const streamEmitter = ipcBridge.conversation?.responseStream;
    if (!streamEmitter) return;

    const buffer = new TurnSpeechBuffer();
    const seenTurns = new Set<string>();
    const seenOrder: string[] = [];
    let config: TextToSpeechConfig | null = null;
    let lastErrorKey = '';
    let lastErrorAt = 0;

    const loadConfig = async (): Promise<TextToSpeechConfig | null> => {
      try {
        config = await loadTextToSpeechConfig();
        return config;
      } catch {
        config = null;
        return null;
      }
    };

    const rememberTurn = (turnKey: string): void => {
      seenTurns.add(turnKey);
      seenOrder.push(turnKey);
      while (seenOrder.length > MAX_REMEMBERED_TURNS) {
        const oldest = seenOrder.shift();
        if (oldest) seenTurns.delete(oldest);
      }
    };

    const notifyError = (error: unknown): void => {
      const ttsError = error instanceof TtsError ? error : null;
      const code = ttsError?.code ?? 'request-failed';
      const messageKey = getTextToSpeechErrorMessageKey(code);
      const now = Date.now();
      if (messageKey === lastErrorKey && now - lastErrorAt < ERROR_TOAST_THROTTLE_MS) {
        return;
      }
      lastErrorKey = messageKey;
      lastErrorAt = now;
      const base = tRef.current(messageKey);
      const detail = ttsError?.detail && code === 'request-failed' ? `: ${ttsError.detail}` : '';
      Message.error(`${base}${detail}`);
    };

    const handleCompletedTurn = async (completed: CompletedTurnSpeech): Promise<void> => {
      // Re-read per turn so a second window (desktop ↔ WebUI) changing the
      // setting takes effect without a reload.
      let current: TextToSpeechConfig;
      try {
        current = await loadTextToSpeechConfig({ force: true });
        config = current;
      } catch {
        return;
      }
      if (!current.enabled) return;
      if (current.onlyActiveConversation) {
        const activeConversation = getCurrentConversation();
        if (activeConversation !== completed.conversationId) return;
      }

      const selected = selectTextsToSpeak(completed.texts, current.speakMode);
      const text = selected.join('\n\n').trim();
      if (!text) return;

      try {
        await speakText(text, { source: 'auto', id: completed.turnKey });
      } catch (error) {
        notifyError(error);
      }
    };

    const handleConfigChanged = () => {
      config = null;
      void loadConfig();
    };

    const disposeStream = streamEmitter.on((message) => {
      const completed = buffer.onMessage(message as TurnSpeechFrame);
      if (!completed) return;
      // Dedup synchronously: reconnects may replay a finished turn.
      if (seenTurns.has(completed.turnKey)) return;
      rememberTurn(completed.turnKey);
      void handleCompletedTurn(completed);
    });

    void loadConfig();
    window.addEventListener(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT, handleConfigChanged);

    return () => {
      disposeStream();
      window.removeEventListener(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT, handleConfigChanged);
    };
  }, []);
};
