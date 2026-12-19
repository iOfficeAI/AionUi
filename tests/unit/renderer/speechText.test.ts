/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { splitTextForSpeech, toSpeakableText } from '@renderer/services/speech/tts/speechText';

describe('toSpeakableText', () => {
  it('drops fenced code blocks by default', () => {
    const text = toSpeakableText('Before.\n```ts\nconst secret = 1;\n```\nAfter.');
    expect(text).toBe('Before. After.');
    expect(text).not.toContain('secret');
  });

  it('keeps code block content when requested', () => {
    const text = toSpeakableText('Run:\n```\nnpm test\n```', { includeCodeBlocks: true });
    expect(text).toContain('npm test');
  });

  it('flattens headings, lists, links and emphasis into sentences', () => {
    const text = toSpeakableText('# Title\n- **first** item\n- [docs](https://example.com)\n1. second item');
    expect(text).not.toMatch(/[#*`[\]]/);
    expect(text).toContain('Title.');
    expect(text).toContain('first item.');
    expect(text).toContain('docs.');
    expect(text).toContain('second item.');
  });

  it('strips think tags and skill suggestion blocks', () => {
    const text = toSpeakableText('Hello <think>internal reasoning</think> world');
    expect(text).toBe('Hello world.');
    expect(text).not.toContain('internal');
  });

  it('returns an empty string for empty or non-string input', () => {
    expect(toSpeakableText('')).toBe('');
    expect(toSpeakableText(undefined as unknown as string)).toBe('');
    expect(toSpeakableText('```\nonly code\n```')).toBe('');
  });

  it('drops horizontal rules and table separator rows', () => {
    const text = toSpeakableText('Alpha\n---\n| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(text).not.toContain('---');
    expect(text).toContain('Alpha.');
  });
});

describe('splitTextForSpeech', () => {
  it('returns no chunks for blank input', () => {
    expect(splitTextForSpeech('   ')).toEqual([]);
    expect(splitTextForSpeech('')).toEqual([]);
  });

  it('keeps a short sentence as one chunk', () => {
    expect(splitTextForSpeech('Hello world.')).toEqual(['Hello world.']);
  });

  it('packs sentences up to maxChars and splits when the limit would be exceeded', () => {
    const chunks = splitTextForSpeech('One two three. Four five six. Seven eight nine.', 20);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(20);
    }
    expect(chunks.join(' ')).toBe('One two three. Four five six. Seven eight nine.');
  });

  it('hard-splits a single sentence longer than maxChars', () => {
    const long = 'word '.repeat(40).trim();
    const chunks = splitTextForSpeech(long, 50);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(50);
    }
  });

  it('splits CJK punctuation without requiring spaces', () => {
    const chunks = splitTextForSpeech('你好。这是测试。', 6);
    expect(chunks.length).toBeGreaterThan(1);
  });
});
