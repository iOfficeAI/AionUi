/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  TextToSpeechConfig,
  TextToSpeechErrorCode,
  TextToSpeechProvider,
} from '@/common/types/provider/textToSpeech';
import { getClientBusinessSetting } from '@/renderer/services/clientBusinessSettings';
import { synthesizeOpenAiSpeech } from './openaiTtsProvider';
import { synthesizePiperSpeech } from './piperTtsProvider';
import { splitTextForSpeech, toSpeakableText } from './speechText';
import { stopSystemSpeech, isSystemSpeechSupported, speakSystemChunk } from './systemTtsProvider';
import { getTestSentence, isValidHttpUrl, normalizeTextToSpeechConfig, resolveTtsLanguage } from './ttsConfig';

/** Dispatched on window whenever the text-to-speech config is saved. */
export const TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT = 'aionui:text-to-speech-config-changed';

/**
 * TTS settings are intentionally per client/device (localStorage) instead of
 * shared backend client settings: enabling TTS in a LAN WebUI browser must not
 * make the desktop app (or another device) start speaking.
 */
export const TEXT_TO_SPEECH_CONFIG_STORAGE_KEY = 'aionui.text-to-speech.config';

export class TtsError extends Error {
  readonly code: TextToSpeechErrorCode;
  readonly detail?: string;

  constructor(code: TextToSpeechErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'TtsError';
    this.code = code;
    this.detail = detail;
  }
}

export const toTtsError = (error: unknown): TtsError => {
  if (error instanceof TtsError) return error;
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('TTS_MISSING_KEY') || raw.includes('TTS_MISSING_CONFIG') || raw.includes('TTS_INVALID_URL')) {
    return new TtsError('not-configured', raw);
  }
  if (raw.includes('TTS_NO_VOICE')) return new TtsError('no-voice', raw);
  if (raw.includes('TTS_MODEL_NOT_DOWNLOADED')) return new TtsError('model-not-downloaded', raw);
  if (raw.includes('TTS_NETWORK') || raw.includes('Failed to fetch') || raw.includes('NetworkError')) {
    return new TtsError('network', raw);
  }
  if (raw.includes('TTS_SYSTEM_UNSUPPORTED') || raw.includes('TTS_UNSUPPORTED')) {
    return new TtsError('unsupported', raw);
  }
  if (raw.includes('TTS_SYSTEM_ERROR') || raw.includes('TTS_PLAYBACK')) {
    return new TtsError('playback', raw);
  }
  if (raw.includes('TTS_REQUEST_FAILED') || raw.includes('PIPER_')) {
    return new TtsError('request-failed', raw.slice(0, 300));
  }
  return new TtsError('request-failed', raw.slice(0, 300) || undefined);
};

export type TtsPlaybackStatus = 'idle' | 'loading' | 'speaking';
export type TtsPlaybackSource = 'auto' | 'manual' | 'test';

export type TtsPlaybackState = {
  status: TtsPlaybackStatus;
  /** Caller-provided id (message id / test) so UI can highlight the active item. */
  id: string | null;
  source: TtsPlaybackSource | null;
  provider: TextToSpeechProvider | null;
};

export type SpeakTextOptions = {
  id?: string;
  source?: TtsPlaybackSource;
  /** Bypass the persisted config (settings test panel uses the in-memory draft). */
  configOverride?: TextToSpeechConfig;
  signal?: AbortSignal;
};

const IDLE_STATE: TtsPlaybackState = { status: 'idle', id: null, source: null, provider: null };

let playbackState: TtsPlaybackState = IDLE_STATE;
const playbackListeners = new Set<() => void>();

const setPlaybackState = (next: TtsPlaybackState): void => {
  if (
    playbackState.status === next.status &&
    playbackState.id === next.id &&
    playbackState.source === next.source &&
    playbackState.provider === next.provider
  ) {
    return;
  }
  playbackState = next;
  for (const listener of playbackListeners) listener();
};

export const subscribeTtsPlayback = (listener: () => void): (() => void) => {
  playbackListeners.add(listener);
  return () => {
    playbackListeners.delete(listener);
  };
};

export const getTtsPlaybackState = (): TtsPlaybackState => playbackState;

let cachedConfig: TextToSpeechConfig | null = null;
let pendingSeedPromise: Promise<TextToSpeechConfig> | null = null;

export const invalidateTextToSpeechConfig = (): void => {
  cachedConfig = null;
  pendingSeedPromise = null;
};

export const loadStoredTextToSpeechConfig = (): TextToSpeechConfig | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TEXT_TO_SPEECH_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeTextToSpeechConfig(parsed as Partial<TextToSpeechConfig>);
  } catch {
    return null;
  }
};

export const saveStoredTextToSpeechConfig = (config: TextToSpeechConfig): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const normalized = normalizeTextToSpeechConfig(config);
    window.localStorage.setItem(TEXT_TO_SPEECH_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch (error) {
    console.error('Failed to save local text-to-speech config:', error);
    return false;
  }
};

if (typeof window !== 'undefined') {
  window.addEventListener(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT, invalidateTextToSpeechConfig);
  // Another tab/window of the same browser origin saving TTS settings.
  window.addEventListener('storage', (event) => {
    if (event.key === TEXT_TO_SPEECH_CONFIG_STORAGE_KEY) {
      invalidateTextToSpeechConfig();
    }
  });
}

/**
 * One-time seed from the legacy shared backend setting. Provider choices and
 * credentials are preserved so users do not have to retype them, but
 * `enabled` is forced off: each client must explicitly opt in on its own.
 */
const seedLegacyTextToSpeechConfig = async (): Promise<TextToSpeechConfig> => {
  try {
    const legacy = await getClientBusinessSetting('tools.textToSpeech');
    const seeded = normalizeTextToSpeechConfig(legacy ? { ...legacy, enabled: false } : undefined);
    saveStoredTextToSpeechConfig(seeded);
    return seeded;
  } catch {
    return normalizeTextToSpeechConfig(undefined);
  }
};

export const loadTextToSpeechConfig = async (options: { force?: boolean } = {}): Promise<TextToSpeechConfig> => {
  if (options.force) invalidateTextToSpeechConfig();
  if (cachedConfig) return cachedConfig;

  const storedLocally = loadStoredTextToSpeechConfig();
  if (storedLocally) {
    cachedConfig = storedLocally;
    return storedLocally;
  }

  if (!pendingSeedPromise) {
    pendingSeedPromise = seedLegacyTextToSpeechConfig()
      .then((config) => {
        cachedConfig = config;
        return config;
      })
      .finally(() => {
        pendingSeedPromise = null;
      });
  }
  return pendingSeedPromise;
};

export const getAppLanguageTag = (): string => {
  if (typeof document !== 'undefined' && document.documentElement.lang) {
    return document.documentElement.lang;
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return navigator.language;
  }
  return 'en-US';
};

const validateTextToSpeechConfig = (config: TextToSpeechConfig): void => {
  if (config.provider === 'system') {
    if (!isSystemSpeechSupported()) {
      throw new TtsError('unsupported', 'speechSynthesis unavailable');
    }
    return;
  }
  if (config.provider === 'openai') {
    const baseUrl = config.openai?.base_url?.trim() ?? '';
    const apiKey = config.openai?.api_key?.trim() ?? '';
    if (baseUrl && !isValidHttpUrl(baseUrl)) {
      throw new TtsError('not-configured', 'invalid base url');
    }
    if (!baseUrl && !apiKey) {
      throw new TtsError('not-configured', 'missing api key');
    }
    if (!config.openai?.model?.trim() || !config.openai?.voice?.trim()) {
      throw new TtsError('not-configured', 'missing model or voice');
    }
    return;
  }
  if (config.provider === 'piper') {
    if (!config.piper?.voiceId?.trim()) {
      throw new TtsError('not-configured', 'missing local voice');
    }
  }
};

let playbackGeneration = 0;
let activeAbortController: AbortController | null = null;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

const cleanupAudio = (): void => {
  if (activeAudio) {
    try {
      activeAudio.pause();
    } catch {
      // Element already discarded.
    }
    activeAudio.src = '';
    activeAudio = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // URL already revoked.
    }
    activeAudioUrl = null;
  }
};

const cancelActivePlayback = (): void => {
  activeAbortController?.abort();
  activeAbortController = null;
  cleanupAudio();
  stopSystemSpeech();
};

export const stopTextToSpeech = (): void => {
  playbackGeneration += 1;
  cancelActivePlayback();
  setPlaybackState(IDLE_STATE);
};

const playAudioBlob = (blob: Blob, volume: number, playbackRate: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const url = URL.createObjectURL(blob);
    activeAudioUrl = url;
    const audio = new Audio(url);
    activeAudio = audio;
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.playbackRate = Math.min(4, Math.max(0.25, playbackRate));

    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', handleAbort);
      audio.onended = null;
      audio.onerror = null;
      if (activeAudio === audio) {
        try {
          audio.pause();
        } catch {
          // Already stopped.
        }
        activeAudio = null;
      }
      if (activeAudioUrl === url) activeAudioUrl = null;
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Already revoked.
      }
      if (error) reject(error);
      else resolve();
    };
    const handleAbort = (): void => {
      try {
        audio.pause();
      } catch {
        // Already stopped.
      }
      finish();
    };

    audio.onended = () => finish();
    audio.onerror = () => finish(new Error('TTS_PLAYBACK_FAILED'));
    signal.addEventListener('abort', handleAbort, { once: true });
    audio.play().catch((error: unknown) => {
      finish(error instanceof Error ? error : new Error('TTS_PLAYBACK_FAILED'));
    });
  });

/**
 * Speak text using the configured provider. Always interrupts any speech in
 * progress (latest request wins). Resolves when playback finishes or is
 * superseded; rejects with {@link TtsError} on configuration/synthesis errors.
 */
export const speakText = async (rawText: string, options: SpeakTextOptions = {}): Promise<void> => {
  playbackGeneration += 1;
  const generation = playbackGeneration;
  cancelActivePlayback();
  // Clear any previous 'speaking' snapshot before validation: a thrown config
  // error below must not leave the UI stuck on the superseded item.
  setPlaybackState(IDLE_STATE);

  const config = normalizeTextToSpeechConfig(options.configOverride ?? (await loadTextToSpeechConfig()));
  if (generation !== playbackGeneration) return;

  const speakable = toSpeakableText(rawText, { includeCodeBlocks: config.speakCodeBlocks });
  if (!speakable) {
    throw new TtsError('empty-text');
  }

  validateTextToSpeechConfig(config);

  const chunks = splitTextForSpeech(speakable, config.provider === 'piper' ? 200 : 400);
  if (chunks.length === 0) {
    throw new TtsError('empty-text');
  }

  const language = resolveTtsLanguage(config.language, getAppLanguageTag());
  const rate = config.rate ?? 1;
  const volume = config.volume ?? 1;
  const abortController = new AbortController();
  activeAbortController = abortController;
  const handleExternalAbort = () => abortController.abort();
  if (options.signal?.aborted) abortController.abort();
  options.signal?.addEventListener('abort', handleExternalAbort, { once: true });

  const isCancelled = (): boolean => generation !== playbackGeneration || abortController.signal.aborted;
  const baseState = {
    id: options.id ?? null,
    source: options.source ?? 'manual',
    provider: config.provider,
  };

  setPlaybackState({ ...baseState, status: 'loading' });

  try {
    for (let index = 0; index < chunks.length; index += 1) {
      if (isCancelled()) return;
      const chunk = chunks[index];

      if (config.provider === 'system') {
        if (index === 0) setPlaybackState({ ...baseState, status: 'speaking' });
        await speakSystemChunk(chunk, {
          voiceURI: config.system?.voiceURI,
          language,
          rate,
          volume,
          signal: abortController.signal,
        });
        continue;
      }

      let blob: Blob;
      if (config.provider === 'openai') {
        blob = await synthesizeOpenAiSpeech(chunk, {
          config: config.openai ?? { api_key: '', model: '', voice: '' },
          rate,
          signal: abortController.signal,
        });
      } else {
        blob = await synthesizePiperSpeech(chunk, {
          voiceId: config.piper?.voiceId ?? '',
          signal: abortController.signal,
        });
      }
      if (isCancelled()) return;
      setPlaybackState({ ...baseState, status: 'speaking' });
      // OpenAI-compatible endpoints honor `speed` server-side; Piper has no
      // speed option in its API, so apply the requested rate during playback.
      await playAudioBlob(blob, volume, config.provider === 'piper' ? rate : 1, abortController.signal);
    }
  } catch (error) {
    if (isCancelled() || (error instanceof DOMException && error.name === 'AbortError')) {
      return;
    }
    throw toTtsError(error);
  } finally {
    options.signal?.removeEventListener('abort', handleExternalAbort);
    if (generation === playbackGeneration) {
      activeAbortController = null;
      cleanupAudio();
      setPlaybackState(IDLE_STATE);
    }
  }
};

/** Speak the localized test sentence with an explicit config draft. */
export const speakTestSentence = async (
  config: TextToSpeechConfig,
  options: { text?: string; signal?: AbortSignal } = {}
): Promise<void> => {
  const normalized = normalizeTextToSpeechConfig(config);
  const language = resolveTtsLanguage(normalized.language, getAppLanguageTag());
  const text = options.text?.trim() || getTestSentence(language);
  return speakText(text, { source: 'test', configOverride: normalized, signal: options.signal });
};
