import { expect, test } from 'vitest';
import type { Theme } from '../tokens.css.ts';
import { dark } from './dark.ts';
import { light } from './light.ts';
import { plain } from './plain.ts';

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [darker = 0, lighter = 0] = [luminance(first), luminance(second)].toSorted((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

type Color = keyof Theme['color'];
const backgrounds = ['bg', 'surface'] as const;
const categories = [
  'category1',
  'category2',
  'category3',
  'category4',
  'category5',
  'category6',
] as const;

/** Every pairing a component may use, with the least contrast it must have. */
const pairings: [foreground: Color, background: Color, least: number][] = [
  ...backgrounds.flatMap((background) =>
    (['ink', 'muted', 'accent', 'danger'] as const).map((foreground): [Color, Color, number] => [
      foreground,
      background,
      5.7,
    ]),
  ),
  ...backgrounds.map((background): [Color, Color, number] => ['line', background, 3.4]),
  ...categories.map((category): [Color, Color, number] => ['onCategory', category, 7.7]),
  ['onAccent', 'accent', 5.7],
  ['onDanger', 'danger', 5.7],
];

const themes = { light, dark, plain };

test('measures contrast as WCAG does', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
  expect(contrast('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
});

test.for(Object.entries(themes))(
  'every permitted pairing is readable in the %s theme',
  ([, theme]) => {
    const tooLow = pairings
      .map(([foreground, background, least]) => ({
        pairing: `${foreground} on ${background}`,
        ratio: contrast(theme.color[foreground], theme.color[background]),
        least,
      }))
      .filter(({ ratio, least }) => ratio < least);

    expect(tooLow).toEqual([]);
  },
);
