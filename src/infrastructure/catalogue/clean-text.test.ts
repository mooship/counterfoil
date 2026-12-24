import { describe, expect, test, vi } from 'vitest';
import { cleanText } from './clean-text.ts';

describe('third-party text', () => {
  test.each([
    ['markup', 'The <b>Paper</b> <a href="x">Lighthouse</a>', 'The Paper Lighthouse'],
    ['a script', '<script>alert(1)</script>Lighthouse', 'alert(1)Lighthouse'],
    ['a tag hidden in a tag', '<<i>script>Lighthouse', 'Lighthouse'],
    ['a tag left open', 'Lighthouse <img src=x onerror=alert(1)', 'Lighthouse'],
    ['a comment', 'Light<!-- hidden -->house', 'Lighthouse'],
    ['direction controls', '\u202EPaper\u2066 \u200FLighthouse\u061C', 'Paper Lighthouse'],
    ['invisible characters', 'Pa\u200Bper\uFEFF Li\u00ADght\u{E0041}', 'Paper Light'],
    ['control characters', 'Paper\u0000\u0007\nLighthouse\t\u2028', 'Paper Lighthouse'],
    ['half an emoji', 'Paper \uD800', 'Paper \uFFFD'],
  ])('loses %s', (_case, text, cleaned) => {
    expect(cleanText(text, 200)).toBe(cleaned);
  });

  test.each(['Love <3', '2 > 1', 'क्‍ष', 'می‌خواهم'])('keeps %s as it is', (text) => {
    expect(cleanText(text, 200)).toBe(text.normalize('NFC'));
  });

  test.each([
    ['markup', '<b></b>'.repeat(100)],
    ['what cannot be seen', '\u200B'.repeat(10_000)],
    ['an emoji that the first cut would split', '\u200B'.repeat(19)],
  ])('is cut before it is cleaned, so what follows much %s is never read', (_case, padding) => {
    expect(cleanText(`${padding}\u{1F3AC}Lighthouse`, 10)).toBe('');
  });

  test('takes no more passes over tags nested deeply than over tags nested once', () => {
    const passesFor = (depth: number) => {
      const replace = vi.spyOn(String.prototype, 'replace');
      try {
        const cleaned = cleanText(`${'<'.repeat(depth)}${'a>'.repeat(depth)}Lamp`, 200);
        return { cleaned, passes: replace.mock.calls.length };
      } finally {
        replace.mockRestore();
      }
    };

    expect(passesFor(100)).toEqual(passesFor(1));
    expect(passesFor(100).cleaned).toBe('Lamp');
  });

  test.each([
    ['variation selectors that can spell hidden words', 'Lamp\u{E0100}\u{E0153}\uFE0F', 'Lamp'],
    ['fillers that look blank', '\u3164\u115F\uFFA0', ''],
    ['joiners that join no letters', '\u200DLamp\u200C \u200D\u200C', 'Lamp'],
    ['a run of joiners', 'La\u200D\u200D\u200Dmp', 'Lamp'],
  ])('loses %s', (_case, text, cleaned) => {
    expect(cleanText(text, 200)).toBe(cleaned);
  });

  test('is cut to length without splitting an emoji', () => {
    expect(cleanText('abcd\u{1F3AC}', 5)).toBe('abcd');
    expect(cleanText('abc defg', 4)).toBe('abc');
  });
});

test('keeps no long pile of marks on one letter, which is slow to normalise', () => {
  const piled = `a${'\u0316\u0301'.repeat(50)}b`;

  const marks = cleanText(piled, 200).normalize('NFD').match(/\p{M}/gu);

  expect(marks).toHaveLength(8);
});
