/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type TextToSpeechProvider = 'system' | 'openai' | 'piper';

/**
 * UI-level source. `custom` is stored as `provider: 'openai'` with a non-empty
 * `base_url`, mirroring how the speech-to-text provider models OpenAI-compatible
 * endpoints.
 */
export type TextToSpeechSource = 'system' | 'openai' | 'custom' | 'piper';

/**
 * Which assistant messages are read aloud when a turn finishes:
 * - `final`: only the concluding assistant reply of the turn
 * - `all`: every assistant text message of the turn, in order
 */
export type TextToSpeechSpeakMode = 'final' | 'all';

export type SystemTextToSpeechConfig = {
  /** Web Speech API `SpeechSynthesisVoice.voiceURI`; empty = auto-pick by language. */
  voiceURI?: string;
};

export type OpenAITextToSpeechConfig = {
  api_key: string;
  /** Empty = official OpenAI endpoint. Non-empty = custom OpenAI-compatible endpoint. */
  base_url?: string;
  model: string;
  voice: string;
};

export type PiperTextToSpeechConfig = {
  /** Catalog id, e.g. `it_IT-paola-medium`. */
  voiceId?: string;
};

export type TextToSpeechConfig = {
  enabled: boolean;
  provider: TextToSpeechProvider;
  speakMode: TextToSpeechSpeakMode;
  /** BCP-47 tag used to match a voice; empty = app language. */
  language?: string;
  /** Playback speed, 0.5–2.0. */
  rate?: number;
  /** Playback volume, 0–1. */
  volume?: number;
  /** Read fenced code blocks aloud. Off by default (code is noise when spoken). */
  speakCodeBlocks?: boolean;
  /** Only read turns from the currently open conversation. */
  onlyActiveConversation?: boolean;
  system?: SystemTextToSpeechConfig;
  openai?: OpenAITextToSpeechConfig;
  piper?: PiperTextToSpeechConfig;
};

export type TextToSpeechErrorCode =
  | 'not-configured'
  | 'no-voice'
  | 'model-not-downloaded'
  | 'request-failed'
  | 'network'
  | 'unsupported'
  | 'playback'
  | 'empty-text';
