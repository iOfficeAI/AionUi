import { describe, expect, it } from 'vitest';
import { buildSearchSnippet } from '@/renderer/pages/conversation/components/ConversationTitleMinimap/minimapUtils';
import { findIgnoreCase } from '@/renderer/utils/chat/findIgnoreCase';

describe('findIgnoreCase', () => {
  it('finds the first match regardless of case', () => {
    expect(findIgnoreCase('Hello World, hello', 'HELLO')).toBe(0);
    expect(findIgnoreCase('Hello World', 'world')).toBe(6);
    expect(findIgnoreCase('Hello World', 'mars')).toBe(-1);
    expect(findIgnoreCase('', 'a')).toBe(-1);
  });

  it('returns the position in the original text when lowercasing makes it longer', () => {
    expect(findIgnoreCase('İzmir', 'zmir')).toBe(1);
    expect(findIgnoreCase('İİ İstanbul', 'İstanbul')).toBe(3);
    expect(findIgnoreCase('😀 İki test', 'TEST')).toBe(7);
  });
});

describe('buildSearchSnippet', () => {
  it('keeps the match in the snippet of a text with many İ characters', () => {
    const text = `${'İlk olarak İstanbul raporunu inceledim. '.repeat(40)}Bağlantı çalışmıyor. ${'Devamı var. '.repeat(20)}`;

    expect(buildSearchSnippet(text, 'bağlantı')).toContain('Bağlantı');
  });
});
