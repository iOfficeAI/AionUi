/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { languageMatches } from './ttsConfig';

const VOICES_TIMEOUT_MS = 1500;

export const isSystemSpeechSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.speechSynthesis !== 'undefined' &&
  typeof window.SpeechSynthesisUtterance !== 'undefined';

export const getSystemVoices = (): SpeechSynthesisVoice[] => {
  if (!isSystemSpeechSupported()) return [];
  try {
    return window.speechSynthesis.getVoices() ?? [];
  } catch {
    return [];
  }
};

export const loadSystemVoices = (timeoutMs: number = VOICES_TIMEOUT_MS): Promise<SpeechSynthesisVoice[]> =>
  new Promise((resolve) => {
    if (!isSystemSpeechSupported()) {
      resolve([]);
      return;
    }
    const immediate = getSystemVoices();
    if (immediate.length > 0) {
      resolve(immediate);
      return;
    }

    let settled = false;
    const finish = (voices: SpeechSynthesisVoice[]) => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
      clearTimeout(timer);
      resolve(voices);
    };
    const handleVoicesChanged = () => finish(getSystemVoices());
    const timer = setTimeout(() => finish(getSystemVoices()), timeoutMs);
    window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
  });

export type SystemVoiceSelection = {
  voice: SpeechSynthesisVoice | null;
  voices: SpeechSynthesisVoice[];
};

/**
 * Pick a system voice: explicit voiceURI first, then a language match, then the
 * browser/OS default voice. Returns null when the platform exposes no voices.
 */
export const selectSystemVoice = (voices: SpeechSynthesisVoice[], voiceURI: string | undefined, language: string) => {
  if (voices.length === 0) return null;
  const preferred = voices.find((voice) => voiceURI && voice.voiceURI === voiceURI);
  if (preferred) return preferred;
  const matching = voices.find((voice) => languageMatches(voice.lang, language));
  if (matching) return matching;
  return voices.find((voice) => voice.default) ?? voices[0];
};

let activeUtterance: SpeechSynthesisUtterance | null = null;

export const stopSystemSpeech = (): void => {
  if (!isSystemSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // cancel() can throw if the engine is already gone (e.g. test teardown).
  }
  activeUtterance = null;
};

export type SpeakSystemChunkOptions = {
  voiceURI?: string;
  language: string;
  rate: number;
  volume: number;
  signal?: AbortSignal;
};

export const speakSystemChunk = async (text: string, options: SpeakSystemChunkOptions): Promise<void> => {
  if (!isSystemSpeechSupported()) {
    throw new Error('TTS_SYSTEM_UNSUPPORTED');
  }

  const voices = getSystemVoices().length > 0 ? getSystemVoices() : await loadSystemVoices();
  const voice = selectSystemVoice(voices, options.voiceURI, options.language);
  if (!voice) {
    throw new Error('TTS_NO_VOICE');
  }

  if (options.signal?.aborted) return;

  return new Promise<void>((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang || options.language || 'en-US';
    utterance.rate = options.rate;
    utterance.volume = options.volume;
    activeUtterance = utterance;

    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', handleAbort);
      if (activeUtterance === utterance) {
        activeUtterance = null;
      }
    };
    const handleAbort = () => {
      cleanup();
      stopSystemSpeech();
      resolve();
    };
    const handleEnd = () => {
      cleanup();
      resolve();
    };
    const handleError = (event: SpeechSynthesisErrorEvent) => {
      cleanup();
      if (options.signal?.aborted || event.error === 'interrupted' || event.error === 'canceled') {
        resolve();
        return;
      }
      reject(new Error(`TTS_SYSTEM_ERROR:${event.error || 'unknown'}`));
    };

    options.signal?.addEventListener('abort', handleAbort, { once: true });
    utterance.onend = handleEnd;
    utterance.onerror = handleError;

    try {
      // cancel() clears any queued/stuck utterance so a new turn starts cleanly.
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
};
