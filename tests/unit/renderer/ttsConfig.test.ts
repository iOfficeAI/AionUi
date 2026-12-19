/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_TO_SPEECH_CONFIG,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_VOLUME_MAX,
  TTS_VOLUME_MIN,
  applyTextToSpeechSource,
  buildSpeechEndpoint,
  deriveTextToSpeechSource,
  getTestSentence,
  getTextToSpeechErrorMessageKey,
  isValidHttpUrl,
  languageMatches,
  normalizeTextToSpeechConfig,
  resolveTtsLanguage,
} from '@renderer/services/speech/tts/ttsConfig';

describe('normalizeTextToSpeechConfig', () => {
  it('returns safe defaults for undefined input', () => {
    const config = normalizeTextToSpeechConfig(undefined);
    expect(config.enabled).toBe(false);
    expect(config.provider).toBe('system');
    expect(config.speakMode).toBe('final');
    expect(config.rate).toBe(1);
  });

  it('clamps rate and volume into supported ranges', () => {
    const config = normalizeTextToSpeechConfig({ rate: 99, volume: -5 });
    expect(config.rate).toBe(TTS_RATE_MAX);
    expect(config.volume).toBe(TTS_VOLUME_MIN);
    expect(normalizeTextToSpeechConfig({ rate: 0.01 }).rate).toBe(TTS_RATE_MIN);
    expect(normalizeTextToSpeechConfig({ volume: 5 }).volume).toBe(TTS_VOLUME_MAX);
  });

  it('falls back to defaults for invalid enum values and non-finite numbers', () => {
    const config = normalizeTextToSpeechConfig({
      provider: 'bogus' as never,
      speakMode: 'bogus' as never,
      rate: Number.NaN,
    });
    expect(config.provider).toBe(DEFAULT_TEXT_TO_SPEECH_CONFIG.provider);
    expect(config.speakMode).toBe('final');
    expect(config.rate).toBe(1);
  });

  it('merges nested provider configs without dropping defaults', () => {
    const config = normalizeTextToSpeechConfig({ openai: { api_key: 'key', model: 'tts-1' } as never });
    expect(config.openai?.api_key).toBe('key');
    expect(config.openai?.model).toBe('tts-1');
    expect(config.openai?.voice).toBe('alloy');
  });
});

describe('deriveTextToSpeechSource', () => {
  it('derives system and piper from their providers', () => {
    expect(deriveTextToSpeechSource(normalizeTextToSpeechConfig({ provider: 'system' }))).toBe('system');
    expect(deriveTextToSpeechSource(normalizeTextToSpeechConfig({ provider: 'piper' }))).toBe('piper');
  });

  it('derives custom from openai provider with a base url', () => {
    const config = normalizeTextToSpeechConfig({
      provider: 'openai',
      openai: { api_key: '', base_url: 'https://host/v1', model: 'm', voice: 'v' },
    });
    expect(deriveTextToSpeechSource(config)).toBe('custom');
  });

  it('treats whitespace-only base url as official openai', () => {
    const config = normalizeTextToSpeechConfig({
      provider: 'openai',
      openai: { api_key: 'k', base_url: '   ', model: 'm', voice: 'v' },
    });
    expect(deriveTextToSpeechSource(config)).toBe('openai');
  });
});

describe('applyTextToSpeechSource', () => {
  it('restores the remembered custom base url when switching back to custom', () => {
    const custom = normalizeTextToSpeechConfig({
      provider: 'openai',
      openai: { api_key: '', base_url: 'https://host/v1', model: 'm', voice: 'v' },
    });
    const official = applyTextToSpeechSource(custom, 'openai');
    expect(official.openai?.base_url).toBe('');
    const restored = applyTextToSpeechSource(official, 'custom', 'https://host/v1');
    expect(restored.provider).toBe('openai');
    expect(restored.openai?.base_url).toBe('https://host/v1');
  });

  it('switches provider to system or piper without clearing openai fields', () => {
    const base = normalizeTextToSpeechConfig({
      provider: 'openai',
      openai: { api_key: 'k', model: 'm', voice: 'v' },
    });
    const piper = applyTextToSpeechSource(base, 'piper');
    expect(piper.provider).toBe('piper');
    expect(piper.openai?.api_key).toBe('k');
    expect(applyTextToSpeechSource(base, 'system').provider).toBe('system');
  });
});

describe('buildSpeechEndpoint', () => {
  it('defaults to the official OpenAI speech endpoint', () => {
    expect(buildSpeechEndpoint('')).toBe('https://api.openai.com/v1/audio/speech');
    expect(buildSpeechEndpoint(undefined)).toBe('https://api.openai.com/v1/audio/speech');
  });

  it('appends /audio/speech once and keeps a full endpoint untouched', () => {
    expect(buildSpeechEndpoint('https://host/v1/')).toBe('https://host/v1/audio/speech');
    expect(buildSpeechEndpoint('https://host/v1/audio/speech/')).toBe('https://host/v1/audio/speech');
  });
});

describe('language helpers', () => {
  it('matches exact tags across dash/underscore and same primary language', () => {
    expect(languageMatches('it_IT', 'it-IT')).toBe(true);
    expect(languageMatches('it-IT', 'it')).toBe(true);
    expect(languageMatches('en-US', 'it-IT')).toBe(false);
  });

  it('falls back to the app language when config language is empty', () => {
    expect(resolveTtsLanguage('', 'it-IT')).toBe('it-IT');
    expect(resolveTtsLanguage('de-DE', 'it-IT')).toBe('de-DE');
    expect(resolveTtsLanguage(undefined, undefined)).toBe('');
  });

  it('provides an Italian test sentence', () => {
    expect(getTestSentence('it-IT')).toContain('Ciao');
    expect(getTestSentence('xx-XX')).toContain('Hello');
  });
});

describe('isValidHttpUrl', () => {
  it('accepts http(s) and rejects other schemes or garbage', () => {
    expect(isValidHttpUrl('https://example.com/v1')).toBe(true);
    expect(isValidHttpUrl('http://localhost:8000')).toBe(true);
    expect(isValidHttpUrl('ftp://example.com')).toBe(false);
    expect(isValidHttpUrl('not a url')).toBe(false);
  });
});

describe('getTextToSpeechErrorMessageKey', () => {
  it('maps every error code to a distinct settings key', () => {
    expect(getTextToSpeechErrorMessageKey('model-not-downloaded')).toBe('settings.textToSpeechErrorModelNotDownloaded');
    expect(getTextToSpeechErrorMessageKey('network')).toBe('settings.textToSpeechErrorNetwork');
    expect(getTextToSpeechErrorMessageKey('request-failed')).toBe('settings.textToSpeechErrorRequestFailed');
  });
});
