/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storageMocks = vi.hoisted(() => ({
  getClientSetting: vi.fn(),
}));

vi.mock('@/renderer/services/clientBusinessSettings', () => ({
  getClientBusinessSetting: (key: string) => storageMocks.getClientSetting(key),
  setClientBusinessSetting: vi.fn(),
  removeClientBusinessSetting: vi.fn(),
}));

import {
  TEXT_TO_SPEECH_CONFIG_STORAGE_KEY,
  invalidateTextToSpeechConfig,
  loadStoredTextToSpeechConfig,
  loadTextToSpeechConfig,
  saveStoredTextToSpeechConfig,
} from '@renderer/services/speech/tts/TtsService';
import { normalizeTextToSpeechConfig } from '@renderer/services/speech/tts/ttsConfig';

beforeEach(() => {
  localStorage.clear();
  invalidateTextToSpeechConfig();
  storageMocks.getClientSetting.mockReset();
});

afterEach(() => {
  localStorage.clear();
  invalidateTextToSpeechConfig();
});

describe('per-client TTS config storage', () => {
  it('saves and loads config from localStorage', () => {
    const saved = saveStoredTextToSpeechConfig(
      normalizeTextToSpeechConfig({ enabled: true, provider: 'openai', speakMode: 'all', rate: 1.5 })
    );
    expect(saved).toBe(true);
    expect(localStorage.getItem(TEXT_TO_SPEECH_CONFIG_STORAGE_KEY)).toContain('"enabled":true');

    const loaded = loadStoredTextToSpeechConfig();
    expect(loaded).toMatchObject({ enabled: true, provider: 'openai', speakMode: 'all', rate: 1.5 });
  });

  it('ignores corrupt or non-object localStorage values', () => {
    localStorage.setItem(TEXT_TO_SPEECH_CONFIG_STORAGE_KEY, '{broken');
    expect(loadStoredTextToSpeechConfig()).toBeNull();
    localStorage.setItem(TEXT_TO_SPEECH_CONFIG_STORAGE_KEY, '[]');
    expect(loadStoredTextToSpeechConfig()).toBeNull();
  });

  it('seeds provider settings from the legacy shared backend config but forces enabled off', async () => {
    storageMocks.getClientSetting.mockResolvedValue({
      enabled: true,
      provider: 'openai',
      speakMode: 'all',
      openai: { api_key: 'sk-legacy', model: 'tts-1', voice: 'nova' },
    });

    const config = await loadTextToSpeechConfig();
    expect(config.enabled).toBe(false);
    expect(config.provider).toBe('openai');
    expect(config.speakMode).toBe('all');
    expect(config.openai?.api_key).toBe('sk-legacy');

    // Seeded locally: later loads do not hit the shared backend setting again.
    await loadTextToSpeechConfig({ force: true });
    expect(storageMocks.getClientSetting).toHaveBeenCalledTimes(1);
  });

  it('prefers local settings over the legacy backend config', async () => {
    saveStoredTextToSpeechConfig(normalizeTextToSpeechConfig({ enabled: true, provider: 'piper' }));
    storageMocks.getClientSetting.mockResolvedValue({ enabled: false, provider: 'openai' });

    const config = await loadTextToSpeechConfig();
    expect(config.provider).toBe('piper');
    expect(config.enabled).toBe(true);
    expect(storageMocks.getClientSetting).not.toHaveBeenCalled();
  });

  it('force-reloads config after a local save (settings change picked up per turn)', async () => {
    saveStoredTextToSpeechConfig(normalizeTextToSpeechConfig({ enabled: false }));
    expect((await loadTextToSpeechConfig()).enabled).toBe(false);

    saveStoredTextToSpeechConfig(normalizeTextToSpeechConfig({ enabled: true }));
    expect((await loadTextToSpeechConfig({ force: true })).enabled).toBe(true);
  });
});
