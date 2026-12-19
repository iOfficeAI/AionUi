/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TextToSpeechConfig, TextToSpeechSource } from '@/common/types/provider/textToSpeech';
import { useTtsPlaybackState } from '@/renderer/hooks/tts';
import { isPiperVoiceStored } from '@/renderer/services/speech/tts/piperModels';
import {
  TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT,
  TtsError,
  getAppLanguageTag,
  getTtsPlaybackState,
  saveStoredTextToSpeechConfig,
  speakTestSentence,
  stopTextToSpeech,
} from '@/renderer/services/speech/tts/TtsService';
import {
  getTestSentence,
  getTextToSpeechErrorMessageKey,
  isValidHttpUrl,
  resolveTtsLanguage,
} from '@/renderer/services/speech/tts/ttsConfig';
import { Alert, Button, Input } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

type TtsTestPanelProps = {
  config: TextToSpeechConfig;
  source: TextToSpeechSource;
};

const TtsTestPanel: React.FC<TtsTestPanelProps> = ({ config, source }) => {
  const { t } = useTranslation();
  const playback = useTtsPlaybackState();
  const [testText, setTestText] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [speakError, setSpeakError] = useState<string | null>(null);

  const language = resolveTtsLanguage(config.language, getAppLanguageTag());
  const defaultSentence = useMemo(() => getTestSentence(language), [language]);
  const isTesting = playback.source === 'test' && playback.status !== 'idle';

  // Leaving the settings page should not leave a test sentence playing; an
  // agent reply (source 'auto') keeps playing.
  useEffect(() => {
    return () => {
      if (getTtsPlaybackState().source === 'test') stopTextToSpeech();
    };
  }, []);

  const validate = useCallback(async (): Promise<string | null> => {
    if (source === 'system') return null;
    if (source === 'piper') {
      const voiceId = config.piper?.voiceId?.trim() ?? '';
      if (!voiceId) return t('settings.textToSpeechTestModelMissing');
      const stored = await isPiperVoiceStored(voiceId);
      if (!stored) return t('settings.textToSpeechTestModelMissing');
      return null;
    }
    const baseUrl = config.openai?.base_url?.trim() ?? '';
    const apiKey = config.openai?.api_key?.trim() ?? '';
    if (source === 'custom') {
      if (!baseUrl) return t('settings.textToSpeechTestMissingBaseUrl');
      if (!isValidHttpUrl(baseUrl)) return t('settings.textToSpeechBaseUrlInvalid');
      return null;
    }
    if (!apiKey) return t('settings.textToSpeechTestMissingKey');
    return null;
  }, [config, source, t]);

  const handleTestClick = useCallback(async () => {
    if (isTesting) {
      stopTextToSpeech();
      return;
    }
    setSpeakError(null);
    const error = await validate();
    setValidationError(error);
    if (error) return;

    saveStoredTextToSpeechConfig(config);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT));
    }

    try {
      await speakTestSentence(config, { text: testText.trim() || defaultSentence });
    } catch (caught) {
      if (caught instanceof TtsError) {
        const base = t(getTextToSpeechErrorMessageKey(caught.code));
        const detail = caught.code === 'request-failed' && caught.detail ? caught.detail : '';
        setSpeakError(detail ? `${base}: ${detail}` : base);
        return;
      }
      const detail = caught instanceof Error ? caught.message : String(caught);
      setSpeakError(detail);
    }
  }, [config, defaultSentence, isTesting, t, testText, validate]);

  const buttonLabel = isTesting ? t('settings.textToSpeechTestStop') : t('settings.textToSpeechTest');
  const statusHint =
    playback.source === 'test' && playback.status === 'loading'
      ? t('settings.textToSpeechTestSynthesizing')
      : playback.source === 'test' && playback.status === 'speaking'
        ? t('settings.textToSpeechTestSpeaking')
        : null;

  return (
    <div className='mt-16px flex flex-col gap-8px'>
      <Input
        value={testText}
        onChange={(value) => setTestText(value)}
        placeholder={defaultSentence}
        aria-label={t('settings.textToSpeechTestText')}
      />
      <div className='flex items-center gap-12px'>
        <Button type='outline' shape='round' onClick={() => void handleTestClick()}>
          {buttonLabel}
        </Button>
        {statusHint && <span className='text-13px text-t-secondary'>{statusHint}</span>}
      </div>
      {validationError && <Alert type='warning' content={validationError} />}
      {speakError && <Alert type='error' content={speakError} />}
    </div>
  );
};

export default TtsTestPanel;
