import { expect, test } from 'vitest';
import type { Theme } from '../tokens.css.ts';
import { dark } from './dark.ts';
import { light } from './light.ts';
import { plain } from './plain.ts';

function linear(hex: string): number[] {
  return [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = linear(hex);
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
  // Inverted, for the current tab.
  ['bg', 'ink', 5.7],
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

test.for(Object.entries(themes))(
  'a divider is seen in the %s theme, and is no border',
  ([, theme]) => {
    for (const background of backgrounds) {
      const ratio = contrast(theme.color.divider, theme.color[background]);
      expect(ratio).toBeGreaterThan(1.2);
      expect(ratio).toBeLessThan(contrast(theme.color.line, theme.color[background]) / 2);
    }
  },
);

/** Oklab, where the distance between two colours follows how different they look. */
function oklab(hex: string): [number, number, number] {
  const [red = 0, green = 0, blue = 0] = linear(hex);
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

function difference(first: string, second: string): number {
  const [a, b] = [oklab(first), oklab(second)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function hueBetween(first: string, second: string): number {
  const [from = 0, to = 0] = [first, second].map((hex) => {
    const [, a, b] = oklab(hex);
    return (Math.atan2(b, a) * 180) / Math.PI;
  });
  return Math.abs(((to - from + 540) % 360) - 180);
}

test.for(categories)('%s is quieter in the dark, and still the same hue', (category) => {
  const [day, night] = [light.color[category], dark.color[category]];
  const chroma = (hex: string) => Math.hypot(oklab(hex)[1], oklab(hex)[2]);

  expect(luminance(night)).toBeLessThan(luminance(day));
  expect(chroma(night)).toBeLessThan(chroma(day));
  expect(difference(day, night)).toBeGreaterThan(0.02);
  expect(hueBetween(day, night)).toBeLessThan(5);
});

test('the dark stock colours can all be told apart', () => {
  const alike = categories.flatMap((first, index) =>
    categories
      .slice(index + 1)
      .filter((second) => difference(dark.color[first], dark.color[second]) < 0.055)
      .map((second) => `${first} and ${second}`),
  );

  expect(alike).toEqual([]);
});
