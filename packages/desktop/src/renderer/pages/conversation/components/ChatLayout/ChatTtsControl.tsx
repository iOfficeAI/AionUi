/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useTextToSpeechEnabled, useTtsPlaybackState } from '@/renderer/hooks/tts';
import { stopTextToSpeech } from '@/renderer/services/speech/tts/TtsService';
import { Button } from '@arco-design/web-react';
import { VolumeMute } from '@icon-park/react';
import classNames from 'classnames';
import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Floating stop control shown in the chat while TTS is reading a reply.
 * Covers auto-read playback too (whose playback id is the turn key, not a
 * single message id), so there is always one obvious way to silence the agent.
 */
const ChatTtsControl: React.FC = () => {
  const { t } = useTranslation();
  const enabled = useTextToSpeechEnabled();
  const playback = useTtsPlaybackState();

  if (!enabled || playback.status === 'idle') {
    return null;
  }

  const isSpeaking = playback.status === 'speaking';
  const label = t('messages.stopReading');

  return (
    <Button
      type='text'
      className='chat-tts-control'
      onClick={stopTextToSpeech}
      aria-label={label}
      title={label}
      data-testid='chat-tts-stop'
    >
      <span
        className={classNames('chat-tts-control__wave', isSpeaking && 'chat-tts-control__wave--active')}
        aria-hidden='true'
      >
        <span />
        <span />
        <span />
      </span>
      <span className='chat-tts-control__label'>{label}</span>
      <VolumeMute theme='outline' size={15} className='chat-tts-control__icon' />
    </Button>
  );
};

export default ChatTtsControl;
