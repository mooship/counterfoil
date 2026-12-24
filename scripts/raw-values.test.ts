import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const rawValues = [
  /#[0-9a-f]{3,8}\b/i,
  /\b(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(/,
  /(?<![\w.])\d*\.?\d+(px|rem|em|pt|vw|vh|ms|s)\b/,
  // vanilla-extract turns a bare number into pixels for these properties.
  /\b(margin|padding|inset|gap|width|height|size|radius|top|right|bottom|left|outline|border|font|letter)\w*:\s*-?[1-9]/i,
];

function rawValuesIn(source: string): string[] {
  return source.split('\n').filter((line) => rawValues.some((pattern) => pattern.test(line)));
}

test.for([
  "color: '#fff'",
  "color: 'rgb(0 0 0)'",
  "padding: '4px'",
  "margin: '-0.5rem auto'",
  "transitionDuration: '200ms'",
  'paddingInline: 8',
])('notices the raw value in %s', (line) => {
  expect(rawValuesIn(line)).toEqual([line]);
});

test.for([
  'margin: 0',
  "width: '100%'",
  "flex: '1 1 0'",
  'padding: tokens.space.md',
  'opacity: 0.5',
])('accepts %s', (line) => {
  expect(rawValuesIn(line)).toEqual([]);
});

test('only themes and media queries contain raw colours, sizes and durations', () => {
  const files = globSync('src/client/**/*.{ts,tsx}').filter(
    (file) => !/\/design\/(themes\/|media\.ts)|\.test\.tsx?$/.test(file),
  );
  const offenders = files.flatMap((file) =>
    rawValuesIn(readFileSync(file, 'utf8')).map((line) => `${file}: ${line.trim()}`),
  );

  expect(files.length).toBeGreaterThan(0);
  expect(offenders).toEqual([]);
});
