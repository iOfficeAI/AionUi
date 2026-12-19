/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { synthesizeOpenAiSpeech } from '@renderer/services/speech/tts/openaiTtsProvider';

const config = {
  api_key: 'sk-test',
  model: 'gpt-4o-mini-tts',
  voice: 'alloy',
};

const audioResponse = () =>
  new Response(new Blob(['audio-bytes'], { type: 'audio/mpeg' }), {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg' },
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('synthesizeOpenAiSpeech', () => {
  it('posts to the official endpoint with auth and returns the audio blob', async () => {
    const fetchMock = vi.fn().mockResolvedValue(audioResponse());
    vi.stubGlobal('fetch', fetchMock);

    const blob = await synthesizeOpenAiSpeech('Ciao', { config, rate: 1 });

    expect(blob.size).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/audio/speech');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'alloy', input: 'Ciao', response_format: 'mp3' });
    expect(body.speed).toBeUndefined();
  });

  it('uses a custom base url, omits auth when key is empty, and includes speed when not 1', async () => {
    const fetchMock = vi.fn().mockResolvedValue(audioResponse());
    vi.stubGlobal('fetch', fetchMock);

    await synthesizeOpenAiSpeech('Hello', {
      config: { ...config, api_key: '', base_url: 'http://localhost:8880/v1/' },
      rate: 1.25,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8880/v1/audio/speech');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect((JSON.parse(String(init.body)) as Record<string, unknown>).speed).toBe(1.25);
  });

  it('rejects missing API key for the official endpoint before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(synthesizeOpenAiSpeech('Hello', { config: { ...config, api_key: '' }, rate: 1 })).rejects.toThrow(
      'TTS_MISSING_KEY'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid custom base url before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      synthesizeOpenAiSpeech('Hello', { config: { ...config, base_url: 'ftp://bad' }, rate: 1 })
    ).rejects.toThrow('TTS_INVALID_URL');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces server error detail and non-2xx status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Invalid voice' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    await expect(synthesizeOpenAiSpeech('Hello', { config, rate: 1 })).rejects.toThrow(
      'TTS_REQUEST_FAILED:400:Invalid voice'
    );
  });

  it('maps fetch failures to a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(synthesizeOpenAiSpeech('Hello', { config, rate: 1 })).rejects.toThrow('TTS_NETWORK');
  });

  it('rejects an empty audio response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob([]), { status: 200 })));
    await expect(synthesizeOpenAiSpeech('Hello', { config, rate: 1 })).rejects.toThrow(
      'TTS_REQUEST_FAILED:empty-audio'
    );
  });
});
