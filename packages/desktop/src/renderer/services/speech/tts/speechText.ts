/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { hasSkillSuggest, stripSkillSuggest } from '@/renderer/utils/chat/skillSuggestParser';
import { hasThinkTags, stripThinkTags } from '@/renderer/utils/chat/thinkTagFilter';

const CODE_FENCE_PATTERN = /```[\s\S]*?```/g;
const CODE_FENCE_CONTENT_PATTERN = /```[^\n]*\n?([\s\S]*?)```/g;

export type SpeakableTextOptions = {
  includeCodeBlocks?: boolean;
};

const stripMarkdownInline = (line: string): string => {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)([^*_]+?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/g, '')
    .replace(/^\s{0,3}>\s?/g, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/g, '')
    .replace(/^\s*[-*+]\s+/g, '')
    .replace(/^\s*\d+[.)]\s+/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Turn assistant markdown into plain text suitable for speech synthesis.
 *
 * Code blocks are dropped unless `includeCodeBlocks` is set: reading code aloud
 * is noise for normal chat. Markdown structure (headings, lists, tables,
 * emphasis, links) is flattened to natural sentences.
 */
export const toSpeakableText = (input: string, options: SpeakableTextOptions = {}): string => {
  if (!input || typeof input !== 'string') return '';

  let text = input;
  if (hasThinkTags(text)) text = stripThinkTags(text);
  if (hasSkillSuggest(text)) text = stripSkillSuggest(text);

  if (options.includeCodeBlocks) {
    text = text.replace(CODE_FENCE_CONTENT_PATTERN, ' $1 ');
  } else {
    text = text.replace(CODE_FENCE_PATTERN, ' ');
  }

  const lines = text.split(/\r?\n/);
  const spokenLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Horizontal rules and table separator rows carry no speakable content.
    if (/^[-*_=|:\s]+$/.test(trimmed) && /[-_=]/.test(trimmed)) continue;

    const cleaned = stripMarkdownInline(trimmed);
    if (!cleaned) continue;
    const endsWithPunctuation = /[.!?;:,…。！？；：]$/.test(cleaned);
    spokenLines.push(endsWithPunctuation ? cleaned : `${cleaned}.`);
  }

  return spokenLines
    .join(' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
};

const splitLongSentence = (sentence: string, maxChars: number): string[] => {
  if (sentence.length <= maxChars) return [sentence];
  const pieces: string[] = [];
  let rest = sentence.trim();

  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    let splitAt = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(' '));
    if (splitAt <= 0) splitAt = maxChars;
    const piece = rest.slice(0, splitAt).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(splitAt).trim();
  }

  if (rest) pieces.push(rest);
  return pieces;
};

/**
 * Split text into synthesis-sized chunks at sentence boundaries so long replies
 * start playing after the first sentence and stay within provider input limits.
 */
export const splitTextForSpeech = (text: string, maxChars = 280): string[] => {
  const normalized = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const safeMax = Math.max(4, Math.floor(maxChars));

  // Sentence-ish units: keep closing punctuation with the sentence, including
  // CJK terminators that are not followed by whitespace.
  const rawSentences = normalized.match(/[^.!?…。！？；;:]+(?:[.!?…。！？；;:]+|$)/g) ?? [normalized];
  const sentences: string[] = [];
  for (const raw of rawSentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    sentences.push(...splitLongSentence(sentence, safeMax));
  }

  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    if (current.length + 1 + sentence.length <= safeMax) {
      current = `${current} ${sentence}`;
      continue;
    }
    chunks.push(current);
    current = sentence;
  }
  if (current) chunks.push(current);

  return chunks.filter((chunk) => chunk.trim().length > 0);
};
