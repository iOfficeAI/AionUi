/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { TtsSession } from '@mintplex-labs/piper-tts-web';

type SynthesizeRequest = { type: 'synthesize'; id: number; voiceId: string; text: string };
type ResetRequest = { type: 'reset'; id: number };
type IncomingRequest = SynthesizeRequest | ResetRequest;

type WorkerScope = {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<IncomingRequest>) => void) | null;
};

const ctx = self as unknown as WorkerScope;

let currentVoiceId: string | null = null;
let session: TtsSession | null = null;

const resetSession = () => {
  // piper-tts-web keeps a static singleton; clearing it makes the next voice
  // load its own ONNX model instead of reusing the previous session.
  (TtsSession as unknown as { _instance?: unknown })._instance = null;
  session = null;
  currentVoiceId = null;
};

const ensureSession = async (voiceId: string): Promise<TtsSession> => {
  if (session && currentVoiceId === voiceId) return session;
  resetSession();
  session = await TtsSession.create({ voiceId });
  currentVoiceId = voiceId;
  return session;
};

ctx.onmessage = async (event: MessageEvent<IncomingRequest>) => {
  const request = event.data;
  if (!request) return;

  if (request.type === 'reset') {
    resetSession();
    ctx.postMessage({ type: 'reset-ack', id: request.id });
    return;
  }

  if (request.type !== 'synthesize') return;

  try {
    const active = await ensureSession(request.voiceId);
    const blob = await active.predict(request.text);
    const buffer = await blob.arrayBuffer();
    ctx.postMessage({ type: 'result', id: request.id, buffer }, [buffer]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.postMessage({ type: 'error', id: request.id, message });
  }
};
