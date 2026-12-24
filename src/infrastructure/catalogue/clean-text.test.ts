import { describe, expect, test } from 'vitest';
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

  test('is cut to length without splitting an emoji', () => {
    expect(cleanText('abcd\u{1F3AC}', 5)).toBe('abcd');
    expect(cleanText('abc defg', 4)).toBe('abc');
  });
});
