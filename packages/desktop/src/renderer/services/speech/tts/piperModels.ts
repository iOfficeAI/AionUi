/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { PIPER_VOICE_CATALOG, getPiperModelPath } from './piperVoices';

export const PIPER_HF_BASE = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main';
const PIPER_OPFS_DIR = 'piper';

export type PiperDownloadProgress = {
  loaded: number;
  total: number;
  ratio: number | null;
  phase: 'model' | 'config';
};

export const isPiperStorageSupported = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';

export const getPiperVoiceUrls = (voiceId: string) => {
  const path = getPiperModelPath(voiceId);
  return {
    modelUrl: `${PIPER_HF_BASE}/${path}`,
    configUrl: `${PIPER_HF_BASE}/${path}.json`,
    modelFileName: `${voiceId}.onnx`,
    configFileName: `${voiceId}.onnx.json`,
  };
};

const getPiperDir = async () => {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(PIPER_OPFS_DIR, { create: true });
};

/** Ids of voices whose model file exists in the origin-private file system. */
export const listStoredPiperVoices = async (): Promise<string[]> => {
  if (!isPiperStorageSupported()) return [];
  try {
    const dir = await getPiperDir();
    const ids = new Set<string>();
    // `keys()` is part of the OPFS async iterable API but missing from older TS DOM libs.
    const iterableDir = dir as FileSystemDirectoryHandle & { keys: () => AsyncIterable<string> };
    for await (const name of iterableDir.keys()) {
      if (typeof name === 'string' && name.endsWith('.onnx')) {
        ids.add(name.slice(0, -'.onnx'.length));
      }
    }
    return Array.from(ids);
  } catch {
    return [];
  }
};

export const isPiperVoiceStored = async (voiceId: string): Promise<boolean> => {
  if (!isPiperStorageSupported() || !voiceId) return false;
  try {
    const dir = await getPiperDir();
    await dir.getFileHandle(`${voiceId}.onnx`);
    await dir.getFileHandle(`${voiceId}.onnx.json`);
    return true;
  } catch {
    return false;
  }
};

export const deletePiperVoice = async (voiceId: string): Promise<void> => {
  if (!isPiperStorageSupported() || !voiceId) return;
  const dir = await getPiperDir();
  await Promise.allSettled([dir.removeEntry(`${voiceId}.onnx`), dir.removeEntry(`${voiceId}.onnx.json`)]);
};

const writeResponseToOpfs = async (
  url: string,
  fileName: string,
  dir: FileSystemDirectoryHandle,
  phase: PiperDownloadProgress['phase'],
  onProgress: ((progress: PiperDownloadProgress) => void) | undefined,
  signal?: AbortSignal
): Promise<void> => {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`PIPER_DOWNLOAD_FAILED:${response.status}`);
  }

  const contentLength = Number(response.headers.get('Content-Length') ?? 0);
  const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();

  try {
    let loaded = 0;
    const report = () => {
      onProgress?.({
        loaded,
        total,
        ratio: total > 0 ? Math.min(1, loaded / total) : null,
        phase,
      });
    };

    const reader = response.body?.getReader();
    if (!reader) {
      const blob = await response.blob();
      await writable.write(blob);
      loaded = blob.size;
      report();
    } else {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          await writable.write(value);
          loaded += value.byteLength;
          report();
        }
      }
    }
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      // Already closed or aborted.
    }
    try {
      await dir.removeEntry(fileName);
    } catch {
      // Nothing to clean up.
    }
    throw error;
  }
};

/**
 * Download a Piper voice (ONNX model + config) into private app storage.
 * Progress reports the model download; the tiny config file follows silently.
 */
export const downloadPiperVoice = async (
  voiceId: string,
  options: { signal?: AbortSignal; onProgress?: (progress: PiperDownloadProgress) => void } = {}
): Promise<void> => {
  if (!PIPER_VOICE_CATALOG.some((voice) => voice.id === voiceId)) {
    throw new Error('PIPER_UNKNOWN_VOICE');
  }
  if (!isPiperStorageSupported()) {
    throw new Error('PIPER_STORAGE_UNAVAILABLE');
  }

  const { modelUrl, configUrl, modelFileName, configFileName } = getPiperVoiceUrls(voiceId);
  const dir = await getPiperDir();

  const removePartial = async (fileName: string) => {
    try {
      await dir.removeEntry(fileName);
    } catch {
      // File was never written or already removed.
    }
  };

  try {
    await writeResponseToOpfs(modelUrl, modelFileName, dir, 'model', options.onProgress, options.signal);
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    await writeResponseToOpfs(configUrl, configFileName, dir, 'config', options.onProgress, options.signal);
  } catch (error) {
    // Never leave half an install behind (model without config or vice versa).
    await Promise.all([removePartial(modelFileName), removePartial(configFileName)]);
    throw error;
  }
};
