/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OpenAITextToSpeechConfig } from '@/common/types/provider/textToSpeech';
import { buildSpeechEndpoint, isValidHttpUrl } from './ttsConfig';

export type SynthesizeOpenAiOptions = {
  config: OpenAITextToSpeechConfig;
  rate: number;
  signal?: AbortSignal;
};

const readErrorDetail = async (response: Response): Promise<string> => {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string; detail?: string };
      if (typeof parsed.error === 'string') return parsed.error;
      if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
        return parsed.error.message;
      }
      if (typeof parsed.message === 'string') return parsed.message;
      if (typeof parsed.detail === 'string') return parsed.detail;
    } catch {
      // Non-JSON error body.
    }
    return text.slice(0, 300);
  } catch {
    return '';
  }
};

/**
 * Synthesize speech through an OpenAI-compatible `/audio/speech` endpoint.
 * Throws typed errors (`TTS_MISSING_KEY`, `TTS_INVALID_URL`, `TTS_NETWORK`,
 * `TTS_REQUEST_FAILED`) that the service maps to localized error codes.
 */
export const synthesizeOpenAiSpeech = async (text: string, options: SynthesizeOpenAiOptions): Promise<Blob> => {
  const baseUrl = options.config.base_url?.trim() ?? '';
  const apiKey = options.config.api_key?.trim() ?? '';
  const model = options.config.model?.trim() ?? '';
  const voice = options.config.voice?.trim() ?? '';

  if (baseUrl && !isValidHttpUrl(baseUrl)) {
    throw new Error('TTS_INVALID_URL');
  }
  if (!baseUrl && !apiKey) {
    throw new Error('TTS_MISSING_KEY');
  }
  if (!model || !voice) {
    throw new Error('TTS_MISSING_CONFIG');
  }

  const endpoint = buildSpeechEndpoint(baseUrl);
  const body: Record<string, unknown> = {
    model,
    input: text,
    voice,
    response_format: 'mp3',
  };
  if (Number.isFinite(options.rate) && Math.abs(options.rate - 1) > 0.001) {
    body.speed = options.rate;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('TTS_NETWORK');
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(
      detail ? `TTS_REQUEST_FAILED:${response.status}:${detail}` : `TTS_REQUEST_FAILED:${response.status}`
    );
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('TTS_REQUEST_FAILED:empty-audio');
  }
  return blob;
};
