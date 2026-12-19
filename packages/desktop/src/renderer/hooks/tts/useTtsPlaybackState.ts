/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT,
  TEXT_TO_SPEECH_CONFIG_STORAGE_KEY,
  getTtsPlaybackState,
  invalidateTextToSpeechConfig,
  loadTextToSpeechConfig,
  subscribeTtsPlayback,
  type TtsPlaybackState,
} from '@/renderer/services/speech/tts/TtsService';

/** Subscribe to the global TTS playback state (idle / loading / speaking). */
export const useTtsPlaybackState = (): TtsPlaybackState =>
  useSyncExternalStore(subscribeTtsPlayback, getTtsPlaybackState, getTtsPlaybackState);

/**
 * Whether text-to-speech is enabled in settings. Stays in sync with the
 * settings panel through the config-changed event.
 */
export const useTextToSpeechEnabled = (): boolean => {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      try {
        const config = await loadTextToSpeechConfig();
        if (!cancelled) setEnabled(Boolean(config.enabled));
      } catch {
        if (!cancelled) setEnabled(false);
      }
    };
    const handleConfigChanged = () => {
      invalidateTextToSpeechConfig();
      void sync();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === TEXT_TO_SPEECH_CONFIG_STORAGE_KEY) {
        handleConfigChanged();
      }
    };

    void sync();
    window.addEventListener(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT, handleConfigChanged);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT, handleConfigChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return enabled;
};
