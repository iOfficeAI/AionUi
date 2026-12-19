/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TextToSpeechConfig, TextToSpeechSource } from '@/common/types/provider/textToSpeech';
import AionSelect from '@/renderer/components/base/AionSelect';
import {
  TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT,
  invalidateTextToSpeechConfig,
  loadTextToSpeechConfig,
  saveStoredTextToSpeechConfig,
  stopTextToSpeech,
} from '@/renderer/services/speech/tts/TtsService';
import {
  DEFAULT_TEXT_TO_SPEECH_CONFIG,
  TTS_LANGUAGE_OPTIONS,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_VOLUME_MAX,
  TTS_VOLUME_MIN,
  applyTextToSpeechSource,
  deriveTextToSpeechSource,
  normalizeTextToSpeechConfig,
} from '@/renderer/services/speech/tts/ttsConfig';
import {
  getSystemVoices,
  isSystemSpeechSupported,
  loadSystemVoices,
} from '@/renderer/services/speech/tts/systemTtsProvider';
import { Divider, Form, Slider, Switch } from '@arco-design/web-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ProviderFields from './ProviderFields';
import TtsTestPanel from './TtsTestPanel';

type OpenAIField = keyof NonNullable<TextToSpeechConfig['openai']>;

const VoiceOutputSection: React.FC = () => {
  const { t } = useTranslation();
  const [config, setConfig] = useState<TextToSpeechConfig>(DEFAULT_TEXT_TO_SPEECH_CONFIG);
  const [source, setSource] = useState<TextToSpeechSource>('system');
  const lastCustomBaseUrlRef = useRef('');
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [systemVoicesLoaded, setSystemVoicesLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const loadConfig = async () => {
      try {
        const normalized = await loadTextToSpeechConfig();
        if (cancelled) return;
        setConfig(normalized);
        setSource(deriveTextToSpeechSource(normalized));
        if (deriveTextToSpeechSource(normalized) === 'custom') {
          lastCustomBaseUrlRef.current = normalized.openai?.base_url ?? '';
        }
      } catch (error) {
        console.error('Failed to load text-to-speech config:', error);
      }
    };

    void loadConfig();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isSystemSpeechSupported()) {
      setSystemVoicesLoaded(true);
      return;
    }
    let cancelled = false;
    const handleVoicesChanged = () => setSystemVoices(getSystemVoices());
    void loadSystemVoices().then((voices) => {
      if (cancelled) return;
      setSystemVoices(voices);
      setSystemVoicesLoaded(true);
    });
    window.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
    return () => {
      cancelled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', handleVoicesChanged);
    };
  }, []);

  const updateConfig = useCallback((updater: (current: TextToSpeechConfig) => TextToSpeechConfig) => {
    setConfig((current) => {
      const next = normalizeTextToSpeechConfig(updater(current));
      if (!saveStoredTextToSpeechConfig(next)) {
        console.error('Failed to save local text-to-speech config');
      }
      invalidateTextToSpeechConfig();
      window.dispatchEvent(new CustomEvent(TEXT_TO_SPEECH_CONFIG_CHANGED_EVENT));
      return next;
    });
  }, []);

  const handleSourceChange = useCallback(
    (value: string) => {
      const nextSource = value as TextToSpeechSource;
      setSource(nextSource);
      updateConfig((current) => {
        if (deriveTextToSpeechSource(current) === 'custom') {
          lastCustomBaseUrlRef.current = current.openai?.base_url ?? '';
        }
        return applyTextToSpeechSource(current, nextSource, lastCustomBaseUrlRef.current);
      });
    },
    [updateConfig]
  );

  const handleOpenAIChange = useCallback(
    (field: OpenAIField, value: string) => {
      updateConfig((current) => ({
        ...current,
        openai: { ...DEFAULT_TEXT_TO_SPEECH_CONFIG.openai, ...current.openai, [field]: value },
      }));
    },
    [updateConfig]
  );

  const handleSystemVoiceChange = useCallback(
    (voiceURI: string) => {
      updateConfig((current) => ({ ...current, system: { ...current.system, voiceURI } }));
    },
    [updateConfig]
  );

  const handlePiperVoiceChange = useCallback(
    (voiceId: string) => {
      updateConfig((current) => ({ ...current, piper: { ...current.piper, voiceId } }));
    },
    [updateConfig]
  );

  const showLanguage = source === 'system' || source === 'piper';
  const rate = config.rate ?? 1;
  const volume = config.volume ?? 1;

  return (
    <div className='px-[12px] md:px-[32px] py-[24px] bg-2 rd-12px md:rd-16px border border-border-2'>
      <div className='flex items-center justify-between gap-12px mb-8px'>
        <div className='flex flex-col gap-4px'>
          <span className='text-14px text-t-primary'>{t('settings.textToSpeech')}</span>
          <span className='text-13px text-t-secondary'>{t('settings.textToSpeechDescription')}</span>
        </div>
        <Switch
          checked={config.enabled}
          onChange={(checked) => {
            if (!checked) stopTextToSpeech();
            updateConfig((current) => ({ ...current, enabled: checked }));
          }}
        />
      </div>

      {config.enabled && (
        <>
          <Divider className='mt-0px mb-20px' />

          <Form layout='horizontal' labelAlign='left' className='space-y-12px'>
            <Form.Item label={t('settings.textToSpeechSource')}>
              <AionSelect value={source} onChange={handleSourceChange}>
                <AionSelect.Option value='system'>{t('settings.textToSpeechSourceSystem')}</AionSelect.Option>
                <AionSelect.Option value='openai'>{t('settings.textToSpeechSourceOpenAI')}</AionSelect.Option>
                <AionSelect.Option value='custom'>{t('settings.textToSpeechSourceCustom')}</AionSelect.Option>
                <AionSelect.Option value='piper'>{t('settings.textToSpeechSourcePiper')}</AionSelect.Option>
              </AionSelect>
            </Form.Item>

            <Form.Item label={t('settings.textToSpeechSpeakMode')}>
              <AionSelect
                value={config.speakMode}
                onChange={(value) =>
                  updateConfig((current) => ({
                    ...current,
                    speakMode: value === 'all' ? 'all' : 'final',
                  }))
                }
              >
                <AionSelect.Option value='final'>{t('settings.textToSpeechSpeakModeFinal')}</AionSelect.Option>
                <AionSelect.Option value='all'>{t('settings.textToSpeechSpeakModeAll')}</AionSelect.Option>
              </AionSelect>
            </Form.Item>

            {showLanguage && (
              <Form.Item label={t('settings.textToSpeechLanguage')}>
                <AionSelect
                  value={config.language ?? ''}
                  onChange={(value) => updateConfig((current) => ({ ...current, language: String(value) }))}
                >
                  <AionSelect.Option value=''>{t('settings.textToSpeechLanguageAuto')}</AionSelect.Option>
                  {TTS_LANGUAGE_OPTIONS.map((option) => (
                    <AionSelect.Option key={option.value} value={option.value}>
                      {option.label}
                    </AionSelect.Option>
                  ))}
                </AionSelect>
              </Form.Item>
            )}

            <ProviderFields
              source={source}
              config={config}
              systemVoices={systemVoices}
              systemVoicesLoaded={systemVoicesLoaded}
              onOpenAIChange={handleOpenAIChange}
              onSystemVoiceChange={handleSystemVoiceChange}
              onPiperVoiceChange={handlePiperVoiceChange}
            />

            <Form.Item label={t('settings.textToSpeechRate')}>
              <div className='flex items-center gap-12px'>
                <Slider
                  className='flex-1 max-w-240px'
                  min={TTS_RATE_MIN}
                  max={TTS_RATE_MAX}
                  step={0.05}
                  value={rate}
                  onChange={(value) => updateConfig((current) => ({ ...current, rate: Number(value) }))}
                />
                <span className='text-13px text-t-secondary w-52px'>{rate.toFixed(2)}×</span>
              </div>
            </Form.Item>

            <Form.Item label={t('settings.textToSpeechVolume')}>
              <div className='flex items-center gap-12px'>
                <Slider
                  className='flex-1 max-w-240px'
                  min={TTS_VOLUME_MIN}
                  max={TTS_VOLUME_MAX}
                  step={0.05}
                  value={volume}
                  onChange={(value) => updateConfig((current) => ({ ...current, volume: Number(value) }))}
                />
                <span className='text-13px text-t-secondary w-52px'>{Math.round(volume * 100)}%</span>
              </div>
            </Form.Item>

            <Form.Item label={t('settings.textToSpeechSpeakCodeBlocks')}>
              <Switch
                checked={Boolean(config.speakCodeBlocks)}
                onChange={(checked) => updateConfig((current) => ({ ...current, speakCodeBlocks: checked }))}
              />
            </Form.Item>

            <Form.Item label={t('settings.textToSpeechOnlyActiveConversation')}>
              <Switch
                checked={Boolean(config.onlyActiveConversation)}
                onChange={(checked) => updateConfig((current) => ({ ...current, onlyActiveConversation: checked }))}
              />
            </Form.Item>
          </Form>

          <TtsTestPanel config={config} source={source} />
        </>
      )}
    </div>
  );
};

export default VoiceOutputSection;
