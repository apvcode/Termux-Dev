import { describe, expect, it } from 'vitest';
import {
  ALLOWED_REACTIONS,
  extractReaction,
  normalizeReaction,
  stripStreamingReaction,
} from '../../../../../src/serve/reactions';

describe('AI reactions helper', () => {
  it('accepts all allowed emojis and normalizes bare heart', () => {
    for (const emoji of ALLOWED_REACTIONS) {
      expect(normalizeReaction(emoji)).toBe(emoji);
    }
    expect(normalizeReaction('\u2764')).toBe('❤️');
    expect(normalizeReaction('  🔥  ')).toBe('🔥');
  });

  it('rejects non-allowlisted emojis and arbitrary text', () => {
    expect(normalizeReaction('💩')).toBeNull();
    expect(normalizeReaction('ok')).toBeNull();
    expect(normalizeReaction('')).toBeNull();
    expect(normalizeReaction(null)).toBeNull();
  });

  it('extracts and strips completed reaction tag', () => {
    expect(extractReaction('Отличная идея!\n<devx-react>🔥</devx-react>')).toEqual({
      cleanText: 'Отличная идея!',
      reaction: '🔥',
    });
    expect(extractReaction('No tag here')).toEqual({
      cleanText: 'No tag here',
      reaction: null,
    });
    expect(extractReaction('Done <devx-react>💩</devx-react>')).toEqual({
      cleanText: 'Done',
      reaction: null,
    });
  });

  it('suppresses partial reaction tag prefixes during streaming without hiding normal HTML/math', () => {
    expect(stripStreamingReaction('Hello <')).toBe('Hello ');
    expect(stripStreamingReaction('Hello <d')).toBe('Hello ');
    expect(stripStreamingReaction('Hello <devx-re')).toBe('Hello ');
    expect(stripStreamingReaction('Hello <devx-react>')).toBe('Hello');
    expect(stripStreamingReaction('Hello <devx-react>❤️')).toBe('Hello');
    expect(stripStreamingReaction('Hello <devx-react>❤️</devx-react>')).toBe('Hello ');
    expect(stripStreamingReaction('x < 5')).toBe('x < 5');
    expect(stripStreamingReaction('<u>text</u>')).toBe('<u>text</u>');
  });
});
