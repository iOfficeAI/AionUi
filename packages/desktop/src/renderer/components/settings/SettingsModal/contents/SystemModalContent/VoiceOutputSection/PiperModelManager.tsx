/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TextToSpeechConfig } from '@/common/types/provider/textToSpeech';
import AionSelect from '@/renderer/components/base/AionSelect';
import {
  deletePiperVoice,
  downloadPiperVoice,
  isPiperStorageSupported,
  listStoredPiperVoices,
  type PiperDownloadProgress,
} from '@/renderer/services/speech/tts/piperModels';
import { PIPER_VOICE_CATALOG, type PiperVoiceOption } from '@/renderer/services/speech/tts/piperVoices';
import { normalizeLanguageTag } from '@/renderer/services/speech/tts/ttsConfig';
import { Alert, Button, Input, Message, Progress, Tag } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

type PiperModelManagerProps = {
  config: TextToSpeechConfig;
  onSelectVoice: (voiceId: string) => void;
};

const formatMb = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MB`;

const findInitialLanguage = (configuredLanguage: string | undefined): string => {
  const normalized = normalizeLanguageTag(configuredLanguage);
  if (!normalized) return '';
  const match = PIPER_VOICE_CATALOG.find((voice) => normalizeLanguageTag(voice.languageCode) === normalized);
  if (match) return match.languageCode;
  const primary = normalized.split('-')[0];
  const primaryMatch = PIPER_VOICE_CATALOG.find(
    (voice) => normalizeLanguageTag(voice.languageCode).split('-')[0] === primary
  );
  return primaryMatch?.languageCode ?? '';
};

const PiperModelManager: React.FC<PiperModelManagerProps> = ({ config, onSelectVoice }) => {
  const { t } = useTranslation();
  const storageSupported = isPiperStorageSupported();
  const [storedIds, setStoredIds] = useState<Set<string>>(new Set());
  const [loadingStored, setLoadingStored] = useState(true);
  const [languageFilter, setLanguageFilter] = useState(() => findInitialLanguage(config.language));
  const [search, setSearch] = useState('');
  const [progressById, setProgressById] = useState<Record<string, PiperDownloadProgress>>({});
  const abortControllersRef = useRef(new Map<string, AbortController>());
  const mountedRef = useRef(true);

  const refreshStored = useCallback(async () => {
    const ids = await listStoredPiperVoices();
    if (!mountedRef.current) return;
    setStoredIds(new Set(ids));
    setLoadingStored(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStored();
    const controllers = abortControllersRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, [refreshStored]);

  const languageOptions = useMemo(() => {
    const seen = new Map<string, PiperVoiceOption>();
    for (const voice of PIPER_VOICE_CATALOG) {
      if (!seen.has(voice.languageCode)) seen.set(voice.languageCode, voice);
    }
    return Array.from(seen.values()).sort((a, b) => a.languageEnglishName.localeCompare(b.languageEnglishName));
  }, []);

  const filteredVoices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return PIPER_VOICE_CATALOG.filter((voice) => {
      if (languageFilter && voice.languageCode !== languageFilter) return false;
      if (!query) return true;
      return (
        voice.id.toLowerCase().includes(query) ||
        voice.name.toLowerCase().includes(query) ||
        voice.languageEnglishName.toLowerCase().includes(query) ||
        voice.languageName.toLowerCase().includes(query)
      );
    });
  }, [languageFilter, search]);

  const activeVoiceId = config.piper?.voiceId ?? '';

  const handleDownload = useCallback(
    (voiceId: string) => {
      if (abortControllersRef.current.has(voiceId)) return;
      const controller = new AbortController();
      abortControllersRef.current.set(voiceId, controller);
      const catalogVoice = PIPER_VOICE_CATALOG.find((voice) => voice.id === voiceId);
      const fallbackTotal = Math.round((catalogVoice?.sizeMb ?? 0) * 1048576);
      setProgressById((prev) => ({
        ...prev,
        [voiceId]: { loaded: 0, total: fallbackTotal, ratio: 0, phase: 'model' },
      }));

      void downloadPiperVoice(voiceId, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!mountedRef.current) return;
          // Some CDNs omit Content-Length; fall back to the catalog size so the
          // progress bar still tracks the download.
          const total = progress.total > 0 ? progress.total : fallbackTotal;
          const ratio = progress.ratio ?? (total > 0 ? Math.min(1, progress.loaded / total) : null);
          setProgressById((prev) => ({ ...prev, [voiceId]: { ...progress, total, ratio } }));
        },
      })
        .then(async () => {
          abortControllersRef.current.delete(voiceId);
          if (!mountedRef.current) return;
          setProgressById((prev) => {
            const next = { ...prev };
            delete next[voiceId];
            return next;
          });
          await refreshStored();
          onSelectVoice(voiceId);
        })
        .catch((error: unknown) => {
          abortControllersRef.current.delete(voiceId);
          if (!mountedRef.current) return;
          setProgressById((prev) => {
            const next = { ...prev };
            delete next[voiceId];
            return next;
          });
          if (error instanceof DOMException && error.name === 'AbortError') return;
          const detail = error instanceof Error ? error.message : String(error);
          Message.error(`${t('settings.textToSpeechPiperDownloadFailed')}: ${detail}`);
        });
    },
    [onSelectVoice, refreshStored, t]
  );

  const handleCancelDownload = useCallback((voiceId: string) => {
    abortControllersRef.current.get(voiceId)?.abort();
  }, []);

  const handleRemove = useCallback(
    (voiceId: string) => {
      void deletePiperVoice(voiceId)
        .then(async () => {
          if (activeVoiceId === voiceId) onSelectVoice('');
          await refreshStored();
        })
        .catch((error: unknown) => {
          const detail = error instanceof Error ? error.message : String(error);
          Message.error(`${t('settings.textToSpeechPiperDeleteFailed')}: ${detail}`);
        });
    },
    [activeVoiceId, onSelectVoice, refreshStored, t]
  );

  if (!storageSupported) {
    return <Alert type='warning' content={t('settings.textToSpeechPiperStorageUnavailable')} />;
  }

  return (
    <div className='flex flex-col gap-10px mb-12px'>
      <div className='text-13px text-t-secondary'>{t('settings.textToSpeechPiperDescription')}</div>
      <div className='flex flex-wrap items-center gap-8px'>
        <AionSelect className='w-200px' value={languageFilter} onChange={(value) => setLanguageFilter(String(value))}>
          <AionSelect.Option value=''>{t('settings.textToSpeechPiperLanguageAll')}</AionSelect.Option>
          {languageOptions.map((voice) => (
            <AionSelect.Option key={voice.languageCode} value={voice.languageCode}>
              {voice.languageName} ({voice.languageEnglishName})
            </AionSelect.Option>
          ))}
        </AionSelect>
        <Input
          className='w-200px'
          value={search}
          allowClear
          placeholder={t('settings.textToSpeechPiperSearchPlaceholder')}
          onChange={(value) => setSearch(value)}
        />
        <span className='text-12px text-t-tertiary'>
          {t('settings.textToSpeechPiperInstallCount', { count: storedIds.size })}
        </span>
      </div>
      <div className='text-12px text-t-tertiary'>{t('settings.textToSpeechPiperFreeSpaceHint')}</div>

      <div className='max-h-360px overflow-y-auto rd-8px border border-border-2 divide-y divide-border-2'>
        {loadingStored ? (
          <div className='p-12px text-13px text-t-secondary'>…</div>
        ) : filteredVoices.length === 0 ? (
          <div className='p-12px text-13px text-t-secondary'>{t('settings.textToSpeechPiperNoModels')}</div>
        ) : (
          filteredVoices.map((voice) => {
            const isStored = storedIds.has(voice.id);
            const isActive = activeVoiceId === voice.id;
            const progress = progressById[voice.id];
            const percent =
              progress?.ratio !== null && progress?.ratio !== undefined ? Math.round(progress.ratio * 100) : undefined;
            return (
              <div
                key={voice.id}
                className={`flex items-center justify-between gap-12px px-12px py-8px ${isActive ? 'bg-2' : ''}`}
              >
                <div className='min-w-0 flex flex-col gap-2px'>
                  <div className='flex items-center gap-6px flex-wrap'>
                    <span className='text-13px text-t-primary truncate'>
                      {voice.name} · {voice.languageName}
                    </span>
                    <Tag size='small' color='gray'>
                      {voice.quality}
                    </Tag>
                    <span className='text-12px text-t-tertiary'>
                      {t('settings.textToSpeechPiperSize', { size: voice.sizeMb })}
                    </span>
                  </div>
                  <span className='text-12px text-t-tertiary truncate'>{voice.id}</span>
                  {progress && (
                    <div className='flex items-center gap-8px mt-4px'>
                      <Progress className='w-160px' size='small' percent={percent} showText={false} />
                      <span className='text-12px text-t-secondary'>
                        {progress.total > 0
                          ? `${formatMb(progress.loaded)} / ${formatMb(progress.total)}`
                          : formatMb(progress.loaded)}
                      </span>
                    </div>
                  )}
                </div>
                <div className='flex items-center gap-6px flex-none'>
                  {progress ? (
                    <Button size='small' type='outline' onClick={() => handleCancelDownload(voice.id)}>
                      {t('settings.textToSpeechTestStop')}
                    </Button>
                  ) : isStored ? (
                    <>
                      {isActive ? (
                        <Tag size='small' color='green'>
                          {t('settings.textToSpeechPiperActive')}
                        </Tag>
                      ) : (
                        <Button size='small' type='primary' onClick={() => onSelectVoice(voice.id)}>
                          {t('settings.textToSpeechPiperSelect')}
                        </Button>
                      )}
                      <Button size='small' type='outline' status='danger' onClick={() => handleRemove(voice.id)}>
                        {t('settings.textToSpeechPiperDelete')}
                      </Button>
                    </>
                  ) : (
                    <Button size='small' type='outline' onClick={() => handleDownload(voice.id)}>
                      {t('settings.textToSpeechPiperDownload')}
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default PiperModelManager;
