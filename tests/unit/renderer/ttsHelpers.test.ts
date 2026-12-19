/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { getPiperVoiceUrls, isPiperStorageSupported } from '@renderer/services/speech/tts/piperModels';
import { PIPER_VOICE_CATALOG, getPiperModelPath } from '@renderer/services/speech/tts/piperVoices';
import { selectSystemVoice } from '@renderer/services/speech/tts/systemTtsProvider';

const fakeVoice = (voiceURI: string, lang: string, isDefault = false) =>
  ({ voiceURI, lang, default: isDefault, name: voiceURI }) as SpeechSynthesisVoice;

describe('Piper voice catalog', () => {
  it('includes Italian voices', () => {
    const italian = PIPER_VOICE_CATALOG.filter((voice) => voice.languageCode === 'it_IT');
    expect(italian.length).toBeGreaterThanOrEqual(2);
    expect(italian.some((voice) => voice.id === 'it_IT-paola-medium')).toBe(true);
  });

  it('derives the Hugging Face path from the voice id', () => {
    expect(getPiperModelPath('it_IT-paola-medium')).toBe('it/it_IT/paola/medium/it_IT-paola-medium.onnx');
    expect(getPiperModelPath('en_US-hfc_female-medium')).toBe(
      'en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx'
    );
  });

  it('builds model and config URLs that the downloader writes to OPFS', () => {
    const urls = getPiperVoiceUrls('it_IT-riccardo-x_low');
    expect(urls.modelUrl).toMatch(/\/it\/it_IT\/riccardo\/x_low\/it_IT-riccardo-x_low\.onnx$/);
    expect(urls.configUrl).toBe(`${urls.modelUrl}.json`);
    expect(urls.modelFileName).toBe('it_IT-riccardo-x_low.onnx');
    expect(urls.configFileName).toBe('it_IT-riccardo-x_low.onnx.json');
  });

  it('reports OPFS storage unavailable when navigator is absent', () => {
    expect(isPiperStorageSupported()).toBe(false);
  });
});

describe('selectSystemVoice', () => {
  const voices = [
    fakeVoice('en-default', 'en-US', true),
    fakeVoice('it-elisa', 'it-IT'),
    fakeVoice('it-luca', 'it-IT'),
  ];

  it('prefers the explicitly selected voiceURI', () => {
    expect(selectSystemVoice(voices, 'it-luca', 'en-US')?.voiceURI).toBe('it-luca');
  });

  it('matches the requested language when no voice is selected', () => {
    expect(selectSystemVoice(voices, '', 'it-IT')?.voiceURI).toBe('it-elisa');
  });

  it('falls back to the default voice and returns null when no voices exist', () => {
    expect(selectSystemVoice(voices, 'missing', 'ja-JP')?.voiceURI).toBe('en-default');
    expect(selectSystemVoice([], '', 'it-IT')).toBeNull();
  });
});
