/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TextToSpeechConfig, TextToSpeechSource } from '@/common/types/provider/textToSpeech';
import AionSelect from '@/renderer/components/base/AionSelect';
import { Alert, Form, Input } from '@arco-design/web-react';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  OPENAI_TTS_MODEL_PRESETS,
  OPENAI_TTS_VOICE_PRESETS,
  isValidHttpUrl,
  languageMatches,
  normalizeLanguageTag,
  resolveTtsLanguage,
} from '@/renderer/services/speech/tts/ttsConfig';
import { getAppLanguageTag } from '@/renderer/services/speech/tts/TtsService';
import PiperModelManager from './PiperModelManager';

type VoiceOutputFieldsProps = {
  source: TextToSpeechSource;
  config: TextToSpeechConfig;
  systemVoices: SpeechSynthesisVoice[];
  systemVoicesLoaded: boolean;
  onOpenAIChange: (field: keyof NonNullable<TextToSpeechConfig['openai']>, value: string) => void;
  onSystemVoiceChange: (voiceURI: string) => void;
  onPiperVoiceChange: (voiceId: string) => void;
};

const FieldLabel: React.FC<{ labelKey: string; requirement: 'required' | 'optional' }> = ({
  labelKey,
  requirement,
}) => {
  const { t } = useTranslation();
  return (
    <span className='inline-flex items-center gap-6px'>
      <span>{t(labelKey)}</span>
      <span aria-hidden='true' className='text-12px text-t-tertiary'>
        ({t(requirement === 'required' ? 'settings.textToSpeechRequired' : 'settings.textToSpeechOptional')})
      </span>
    </span>
  );
};

const withCurrentOption = (presets: string[], current: string): string[] => {
  const trimmed = current.trim();
  if (!trimmed || presets.includes(trimmed)) return [...presets];
  return [...presets, trimmed];
};

const VoiceOutputFields: React.FC<VoiceOutputFieldsProps> = ({
  source,
  config,
  systemVoices,
  systemVoicesLoaded,
  onOpenAIChange,
  onSystemVoiceChange,
  onPiperVoiceChange,
}) => {
  const { t } = useTranslation();
  const language = resolveTtsLanguage(config.language, getAppLanguageTag());

  const filteredSystemVoices = useMemo(() => {
    if (!language) return systemVoices;
    const exact = systemVoices.filter((voice) => normalizeLanguageTag(voice.lang) === normalizeLanguageTag(language));
    if (exact.length > 0) return exact;
    const primaryMatches = systemVoices.filter((voice) => languageMatches(voice.lang, language));
    return primaryMatches.length > 0 ? primaryMatches : systemVoices;
  }, [language, systemVoices]);

  if (source === 'system') {
    return (
      <>
        <Form.Item label={t('settings.textToSpeechSystemVoice')}>
          <AionSelect
            value={config.system?.voiceURI ?? ''}
            onChange={onSystemVoiceChange}
            loading={!systemVoicesLoaded}
            disabled={systemVoices.length === 0}
          >
            <AionSelect.Option value=''>{t('settings.textToSpeechSystemDefaultVoice')}</AionSelect.Option>
            {filteredSystemVoices.map((voice) => (
              <AionSelect.Option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} ({voice.lang})
              </AionSelect.Option>
            ))}
          </AionSelect>
        </Form.Item>
        {!systemVoicesLoaded && (
          <div className='text-13px text-t-secondary mb-12px'>{t('settings.textToSpeechSystemVoicesLoading')}</div>
        )}
        {systemVoicesLoaded && systemVoices.length === 0 && (
          <Alert type='warning' content={t('settings.textToSpeechSystemNoVoices')} />
        )}
      </>
    );
  }

  if (source === 'piper') {
    return <PiperModelManager config={config} onSelectVoice={onPiperVoiceChange} />;
  }

  const isCustom = source === 'custom';
  const openai = config.openai ?? { api_key: '', model: '', voice: '' };
  const baseUrl = openai.base_url ?? '';
  const isBaseUrlInvalid = isCustom && baseUrl.trim() !== '' && !isValidHttpUrl(baseUrl);

  return (
    <>
      {isCustom && (
        <Form.Item
          label={<FieldLabel labelKey='settings.textToSpeechBaseUrl' requirement='required' />}
          validateStatus={isBaseUrlInvalid ? 'error' : undefined}
          help={isBaseUrlInvalid ? t('settings.textToSpeechBaseUrlInvalid') : undefined}
        >
          <Input
            value={baseUrl}
            placeholder={t('settings.textToSpeechBaseUrlPlaceholder')}
            onChange={(value) => onOpenAIChange('base_url', value)}
          />
        </Form.Item>
      )}
      <Form.Item
        label={<FieldLabel labelKey='settings.textToSpeechApiKey' requirement={isCustom ? 'optional' : 'required'} />}
      >
        <Input.Password
          value={openai.api_key}
          visibilityToggle
          onChange={(value) => onOpenAIChange('api_key', value)}
        />
      </Form.Item>
      <Form.Item label={t('settings.textToSpeechModel')}>
        <AionSelect
          value={openai.model || undefined}
          onChange={(value) => onOpenAIChange('model', String(value))}
          allowCreate={isCustom}
          showSearch
          placeholder={isCustom ? t('settings.textToSpeechModelPlaceholder') : undefined}
        >
          {withCurrentOption(OPENAI_TTS_MODEL_PRESETS, openai.model).map((model) => (
            <AionSelect.Option key={model} value={model}>
              {model}
            </AionSelect.Option>
          ))}
        </AionSelect>
      </Form.Item>
      <Form.Item label={t('settings.textToSpeechVoice')}>
        <AionSelect
          value={openai.voice || undefined}
          onChange={(value) => onOpenAIChange('voice', String(value))}
          allowCreate
          showSearch
          placeholder={t('settings.textToSpeechVoicePlaceholder')}
        >
          {withCurrentOption(OPENAI_TTS_VOICE_PRESETS, openai.voice).map((voice) => (
            <AionSelect.Option key={voice} value={voice}>
              {voice}
            </AionSelect.Option>
          ))}
        </AionSelect>
      </Form.Item>
    </>
  );
};

export default VoiceOutputFields;
