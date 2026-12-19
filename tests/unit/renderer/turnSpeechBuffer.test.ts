/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { TurnSpeechBuffer, selectTextsToSpeak } from '@renderer/services/speech/tts/turnSpeechBuffer';

describe('TurnSpeechBuffer', () => {
  it('collects streamed text chunks and returns them on finish', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1', turn_id: 't1' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'Hello ' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'world' });
    const completed = buffer.onMessage({ type: 'finish', conversation_id: 'c1', turn_id: 't1' });
    expect(completed?.texts).toEqual(['Hello world']);
    expect(completed?.turnKey).toBe('c1:t1');
  });

  it('returns null on finish when nothing was spoken', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    expect(buffer.onMessage({ type: 'finish', conversation_id: 'c1' })).toBeNull();
  });

  it('ignores user-position frames', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'u1', position: 'right', data: 'my question' });
    expect(buffer.onMessage({ type: 'finish', conversation_id: 'c1' })).toBeNull();
  });

  it('replaces text when a frame carries replace semantics', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'draft' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', replace: true, data: 'final' });
    const completed = buffer.onMessage({ type: 'finish', conversation_id: 'c1' });
    expect(completed?.texts).toEqual(['final']);
  });

  it('splits a shared msg_id into segments after a tool call boundary', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'Checking.' });
    buffer.onMessage({ type: 'tool_call', conversation_id: 'c1', msg_id: 'm1', data: {} });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'Done.' });
    const completed = buffer.onMessage({ type: 'finish', conversation_id: 'c1' });
    expect(completed?.texts).toEqual(['Checking.', 'Done.']);
  });

  it('clears the turn buffer on error frames', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'Partial' });
    buffer.onMessage({ type: 'error', conversation_id: 'c1' });
    expect(buffer.onMessage({ type: 'finish', conversation_id: 'c1' })).toBeNull();
  });

  it('keeps conversations isolated and ignores hidden frames', () => {
    const buffer = new TurnSpeechBuffer();
    buffer.onMessage({ type: 'start', conversation_id: 'c1' });
    buffer.onMessage({ type: 'start', conversation_id: 'c2' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm1', data: 'one' });
    buffer.onMessage({ type: 'text', conversation_id: 'c1', msg_id: 'm2', data: 'hidden', hidden: true });
    buffer.onMessage({ type: 'text', conversation_id: 'c2', msg_id: 'm3', data: 'two' });
    expect(buffer.onMessage({ type: 'finish', conversation_id: 'c1' })?.texts).toEqual(['one']);
    expect(buffer.onMessage({ type: 'finish', conversation_id: 'c2' })?.texts).toEqual(['two']);
  });
});

describe('selectTextsToSpeak', () => {
  it('selects only the last message for final mode', () => {
    expect(selectTextsToSpeak(['first', 'second', 'third'], 'final')).toEqual(['third']);
  });

  it('selects every message for all mode and handles empty input', () => {
    expect(selectTextsToSpeak(['first', 'second'], 'all')).toEqual(['first', 'second']);
    expect(selectTextsToSpeak([], 'final')).toEqual([]);
  });
});
