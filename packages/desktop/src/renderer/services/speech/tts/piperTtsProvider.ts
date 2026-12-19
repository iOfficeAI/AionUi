/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isPiperVoiceStored } from './piperModels';

type WorkerReply =
  | { type: 'result'; id: number; buffer: ArrayBuffer }
  | { type: 'error'; id: number; message: string }
  | { type: 'reset-ack'; id: number };

type PendingRequest = {
  resolve: (buffer: ArrayBuffer) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
};

class PiperWorkerUnavailableError extends Error {
  constructor() {
    super('PIPER_WORKER_UNAVAILABLE');
    this.name = 'PiperWorkerUnavailableError';
  }
}

let worker: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingRequest>();

const failAllPending = (error: unknown) => {
  for (const [id, request] of pendingRequests) {
    request.cleanup();
    request.reject(error);
    pendingRequests.delete(id);
  }
};

const getWorker = (): Worker | null => {
  if (workerUnavailable) return null;
  if (worker) return worker;
  try {
    const instance = new Worker(new URL('./piperWorker.ts', import.meta.url), { type: 'module' });
    instance.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (!reply) return;
      const request = pendingRequests.get(reply.id);
      if (!request) return;
      pendingRequests.delete(reply.id);
      request.cleanup();
      if (reply.type === 'result') {
        request.resolve(reply.buffer);
      } else if (reply.type === 'error') {
        request.reject(new Error(`PIPER_SYNTHESIS_FAILED:${reply.message}`));
      } else {
        request.resolve(new ArrayBuffer(0));
      }
    };
    instance.onerror = () => {
      workerUnavailable = true;
      failAllPending(new PiperWorkerUnavailableError());
      instance.terminate();
      if (worker === instance) worker = null;
    };
    worker = instance;
    return instance;
  } catch {
    workerUnavailable = true;
    return null;
  }
};

const requestWorker = (instance: Worker, voiceId: string, text: string, signal?: AbortSignal): Promise<ArrayBuffer> => {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = nextRequestId++;
    const handleAbort = () => {
      const request = pendingRequests.get(id);
      if (!request) return;
      pendingRequests.delete(id);
      request.cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const cleanup = () => signal?.removeEventListener('abort', handleAbort);
    pendingRequests.set(id, { resolve, reject, cleanup });
    signal?.addEventListener('abort', handleAbort, { once: true });
    try {
      instance.postMessage({ type: 'synthesize', id, voiceId, text });
    } catch {
      pendingRequests.delete(id);
      cleanup();
      workerUnavailable = true;
      reject(new PiperWorkerUnavailableError());
    }
  });
};

type MainThreadSession = { predict: (text: string) => Promise<Blob> };
let mainThreadSession: MainThreadSession | null = null;
let mainThreadVoiceId: string | null = null;

const synthesizeMainThread = async (voiceId: string, text: string): Promise<Blob> => {
  const { TtsSession } = await import('@mintplex-labs/piper-tts-web');
  if (!mainThreadSession || mainThreadVoiceId !== voiceId) {
    (TtsSession as unknown as { _instance?: unknown })._instance = null;
    mainThreadSession = await TtsSession.create({ voiceId });
    mainThreadVoiceId = voiceId;
  }
  return mainThreadSession.predict(text);
};

const isAbortError = (error: unknown): boolean =>
  (error instanceof DOMException && error.name === 'AbortError') ||
  (error instanceof Error && error.name === 'AbortError');

export type SynthesizePiperOptions = {
  voiceId: string;
  signal?: AbortSignal;
};

/**
 * Synthesize speech with a locally downloaded Piper model. Inference runs in a
 * dedicated worker to keep the UI responsive; if workers are unavailable the
 * code falls back to the main thread.
 */
export const synthesizePiperSpeech = async (text: string, options: SynthesizePiperOptions): Promise<Blob> => {
  const voiceId = options.voiceId?.trim();
  if (!voiceId) {
    throw new Error('TTS_MISSING_CONFIG');
  }
  const stored = await isPiperVoiceStored(voiceId);
  if (!stored) {
    throw new Error('TTS_MODEL_NOT_DOWNLOADED');
  }

  const instance = getWorker();
  if (instance) {
    try {
      const buffer = await requestWorker(instance, voiceId, text, options.signal);
      return new Blob([buffer], { type: 'audio/x-wav' });
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (!(error instanceof PiperWorkerUnavailableError)) throw error;
    }
  }

  const blob = await synthesizeMainThread(voiceId, text);
  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  return blob;
};

/** Test helper: reset worker/session state between unit runs. */
export const resetPiperProviderForTest = (): void => {
  worker?.terminate();
  worker = null;
  workerUnavailable = false;
  pendingRequests.clear();
  mainThreadSession = null;
  mainThreadVoiceId = null;
};
