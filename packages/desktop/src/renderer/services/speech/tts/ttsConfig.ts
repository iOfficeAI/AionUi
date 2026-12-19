/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  TextToSpeechConfig,
  TextToSpeechErrorCode,
  TextToSpeechSource,
} from '@/common/types/provider/textToSpeech';

export const OPENAI_TTS_MODEL_PRESETS = ['gpt-4o-mini-tts', 'gpt-4o-mini-tts-2025-12-15', 'tts-1', 'tts-1-hd'];

export const OPENAI_TTS_VOICE_PRESETS = [
  'alloy',
  'ash',
  'ballad',
  'cedar',
  'coral',
  'echo',
  'fable',
  'marin',
  'onyx',
  'nova',
  'sage',
  'shimmer',
  'verse',
];

export const OPENAI_TTS_DEFAULT_BASE_URL = 'https://api.openai.com/v1';

export const TTS_RATE_MIN = 0.5;
export const TTS_RATE_MAX = 2;
export const TTS_VOLUME_MIN = 0;
export const TTS_VOLUME_MAX = 1;

/** Language autonyms are intentionally not translated. */
export const TTS_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'it-IT', label: 'Italiano' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'zh-CN', label: '中文（简体）' },
  { value: 'zh-TW', label: '中文（繁體）' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'es-ES', label: 'Español' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'pt-BR', label: 'Português (BR)' },
  { value: 'ru-RU', label: 'Русский' },
  { value: 'uk-UA', label: 'Українська' },
  { value: 'tr-TR', label: 'Türkçe' },
  { value: 'pl-PL', label: 'Polski' },
  { value: 'nl-NL', label: 'Nederlands' },
  { value: 'ar-SA', label: 'العربية' },
  { value: 'fa-IR', label: 'فارسی' },
];

export const DEFAULT_TEXT_TO_SPEECH_CONFIG: TextToSpeechConfig = {
  enabled: false,
  provider: 'system',
  speakMode: 'final',
  language: '',
  rate: 1,
  volume: 1,
  speakCodeBlocks: false,
  onlyActiveConversation: false,
  system: {
    voiceURI: '',
  },
  openai: {
    api_key: '',
    base_url: '',
    model: 'gpt-4o-mini-tts',
    voice: 'alloy',
  },
  piper: {
    voiceId: '',
  },
};

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
};

export const normalizeTextToSpeechConfig = (config?: Partial<TextToSpeechConfig> | null): TextToSpeechConfig => {
  const provider =
    config?.provider === 'openai' || config?.provider === 'piper' || config?.provider === 'system'
      ? config.provider
      : DEFAULT_TEXT_TO_SPEECH_CONFIG.provider;
  const speakMode = config?.speakMode === 'all' || config?.speakMode === 'final' ? config.speakMode : 'final';

  return {
    ...DEFAULT_TEXT_TO_SPEECH_CONFIG,
    ...config,
    enabled: Boolean(config?.enabled),
    provider,
    speakMode,
    language: typeof config?.language === 'string' ? config.language : '',
    rate: clamp(config?.rate, TTS_RATE_MIN, TTS_RATE_MAX, DEFAULT_TEXT_TO_SPEECH_CONFIG.rate ?? 1),
    volume: clamp(config?.volume, TTS_VOLUME_MIN, TTS_VOLUME_MAX, DEFAULT_TEXT_TO_SPEECH_CONFIG.volume ?? 1),
    speakCodeBlocks: Boolean(config?.speakCodeBlocks),
    onlyActiveConversation: Boolean(config?.onlyActiveConversation),
    system: {
      ...DEFAULT_TEXT_TO_SPEECH_CONFIG.system,
      ...config?.system,
    },
    openai: {
      ...DEFAULT_TEXT_TO_SPEECH_CONFIG.openai,
      ...config?.openai,
    },
    piper: {
      ...DEFAULT_TEXT_TO_SPEECH_CONFIG.piper,
      ...config?.piper,
    },
  };
};

export const deriveTextToSpeechSource = (config: TextToSpeechConfig): TextToSpeechSource => {
  if (config.provider === 'system') return 'system';
  if (config.provider === 'piper') return 'piper';
  return config.openai?.base_url?.trim() ? 'custom' : 'openai';
};

/**
 * Apply a UI source choice onto the stored config shape. The remembered custom
 * base URL restores the last value after toggling custom → official → custom.
 */
export const applyTextToSpeechSource = (
  config: TextToSpeechConfig,
  source: TextToSpeechSource,
  rememberedCustomBaseUrl = ''
): TextToSpeechConfig => {
  if (source === 'system' || source === 'piper') {
    return { ...config, provider: source };
  }
  if (source === 'custom') {
    const currentBaseUrl = config.openai?.base_url?.trim() ? config.openai.base_url : rememberedCustomBaseUrl;
    return {
      ...config,
      provider: 'openai',
      openai: { ...DEFAULT_TEXT_TO_SPEECH_CONFIG.openai, ...config.openai, base_url: currentBaseUrl },
    };
  }
  return {
    ...config,
    provider: 'openai',
    openai: { ...DEFAULT_TEXT_TO_SPEECH_CONFIG.openai, ...config.openai, base_url: '' },
  };
};

export const isValidHttpUrl = (value: string): boolean => {
  if (!value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Resolve the OpenAI-compatible speech endpoint from a base URL. Empty falls
 * back to the official API; a URL that already points at `/audio/speech` is
 * used as-is so users can paste the full endpoint.
 */
export const buildSpeechEndpoint = (baseUrl?: string): string => {
  const trimmed = (baseUrl ?? '').trim();
  const base = trimmed || OPENAI_TTS_DEFAULT_BASE_URL;
  const withoutTrailingSlash = base.replace(/\/+$/, '');
  if (withoutTrailingSlash.endsWith('/audio/speech')) {
    return withoutTrailingSlash;
  }
  return `${withoutTrailingSlash}/audio/speech`;
};

/** Normalize a language tag to lowercase with dashes (`it_IT` → `it-it`). */
export const normalizeLanguageTag = (tag?: string): string => (tag ?? '').trim().replace(/_/g, '-').toLowerCase();

/** Whether a voice language tag matches a requested language (exact or same primary subtag). */
export const languageMatches = (voiceLanguage: string | undefined, requested: string | undefined): boolean => {
  const voice = normalizeLanguageTag(voiceLanguage);
  const target = normalizeLanguageTag(requested);
  if (!voice) return false;
  if (!target) return true;
  if (voice === target) return true;
  const voicePrimary = voice.split('-')[0];
  const targetPrimary = target.split('-')[0];
  return voicePrimary !== '' && voicePrimary === targetPrimary;
};

export const resolveTtsLanguage = (configLanguage: string | undefined, appLanguage: string | undefined): string => {
  const configured = (configLanguage ?? '').trim();
  if (configured) return configured;
  return (appLanguage ?? '').trim();
};

export const getTestSentence = (language: string | undefined): string => {
  const primary = normalizeLanguageTag(language).split('-')[0];
  switch (primary) {
    case 'it':
      return 'Ciao! Questa è una prova della sintesi vocale.';
    case 'de':
      return 'Hallo! Dies ist ein Test der Sprachausgabe.';
    case 'es':
      return '¡Hola! Esta es una prueba de la síntesis de voz.';
    case 'fr':
      return 'Bonjour ! Ceci est un test de la synthèse vocale.';
    case 'pt':
      return 'Olá! Este é um teste da síntese de voz.';
    case 'ru':
      return 'Привет! Это проверка синтеза речи.';
    case 'uk':
      return 'Привіт! Це перевірка синтезу мовлення.';
    case 'tr':
      return 'Merhaba! Bu bir metinden konuşmaya testidir.';
    case 'zh':
      return '你好！这是语音合成测试。';
    case 'ja':
      return 'こんにちは！これは音声合成のテストです。';
    case 'ko':
      return '안녕하세요! 이것은 음성 합성 테스트입니다.';
    case 'ar':
      return 'مرحبًا! هذا اختبار لتحويل النص إلى كلام.';
    case 'fa':
      return 'سلام! این یک آزمایش تبدیل متن به گفتار است.';
    case 'nl':
      return 'Hallo! Dit is een test van tekst-naar-spraak.';
    case 'pl':
      return 'Cześć! To jest test syntezy mowy.';
    default:
      return 'Hello! This is a test of the text-to-speech voice.';
  }
};

export const getTextToSpeechErrorMessageKey = (code: TextToSpeechErrorCode): string => {
  switch (code) {
    case 'not-configured':
      return 'settings.textToSpeechErrorNotConfigured';
    case 'no-voice':
      return 'settings.textToSpeechErrorNoVoice';
    case 'model-not-downloaded':
      return 'settings.textToSpeechErrorModelNotDownloaded';
    case 'network':
      return 'settings.textToSpeechErrorNetwork';
    case 'unsupported':
      return 'settings.textToSpeechErrorUnsupported';
    case 'playback':
      return 'settings.textToSpeechErrorPlayback';
    case 'empty-text':
      return 'settings.textToSpeechErrorEmptyText';
    case 'request-failed':
    default:
      return 'settings.textToSpeechErrorRequestFailed';
  }
};
