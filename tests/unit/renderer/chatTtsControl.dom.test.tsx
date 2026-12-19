/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

const ttsMocks = vi.hoisted(() => ({
  enabled: true,
  playback: {
    status: 'idle' as 'idle' | 'loading' | 'speaking',
    id: null as string | null,
    source: null,
    provider: null,
  },
  stop: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/renderer/hooks/tts', () => ({
  useTextToSpeechEnabled: () => ttsMocks.enabled,
  useTtsPlaybackState: () => ttsMocks.playback,
}));
vi.mock('@/renderer/services/speech/tts/TtsService', () => ({
  stopTextToSpeech: () => ttsMocks.stop(),
}));

import ChatTtsControl from '@renderer/pages/conversation/components/ChatLayout/ChatTtsControl';

afterEach(() => {
  ttsMocks.enabled = true;
  ttsMocks.playback = { status: 'idle', id: null, source: null, provider: null };
  ttsMocks.stop.mockClear();
});

describe('ChatTtsControl', () => {
  it('is hidden while TTS is disabled or idle', () => {
    ttsMocks.playback = { status: 'speaking', id: 't1', source: 'auto', provider: 'system' };
    ttsMocks.enabled = false;
    const { container, rerender } = render(<ChatTtsControl />);
    expect(container.firstChild).toBeNull();

    ttsMocks.enabled = true;
    ttsMocks.playback = { status: 'idle', id: null, source: null, provider: null };
    rerender(<ChatTtsControl />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the stop button while speaking and calls stopTextToSpeech on click', () => {
    ttsMocks.playback = { status: 'speaking', id: 'c1:t1', source: 'auto', provider: 'openai' };
    render(<ChatTtsControl />);
    const button = screen.getByTestId('chat-tts-stop');
    expect(button.getAttribute('aria-label')).toBe('messages.stopReading');
    fireEvent.click(button);
    expect(ttsMocks.stop).toHaveBeenCalledTimes(1);
  });

  it('is also available while synthesizing (loading)', () => {
    ttsMocks.playback = { status: 'loading', id: 'c1:t1', source: 'auto', provider: 'piper' };
    render(<ChatTtsControl />);
    expect(screen.getByTestId('chat-tts-stop')).toBeTruthy();
  });
});
