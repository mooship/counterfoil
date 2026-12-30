/*
 * Cuts the Latin letters of Archivo down to what the themes use, in two files of half the size:
 * the text, at its normal width and any weight from body to bold, and the titles, at their one
 * width and weight. What few titles need, the letters outside Latin, stays as Fontsource gives it
 * (src/client/design/fonts/archivo.css). Run `pnpm fonts` after changing a width or a weight in a
 * theme, or updating the font, and commit what it writes.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import subsetFont from 'subset-font';
import { light } from '../src/client/design/themes/light.ts';

const from = 'node_modules/@fontsource-variable/archivo';

/** Writes the two files and their licence. */
export async function makeFonts(into: string): Promise<void> {
  const latin = readFileSync(`${from}/standard.css`, 'utf8')
    .split('@font-face')
    .find((rule) => rule.includes('files/archivo-latin-standard-normal'));
  const ranges = latin?.match(/unicode-range: ([^;]+);/)?.[1];
  if (!ranges) throw new Error('The Latin font is not where it was');
  const letters = ranges
    .split(',')
    .flatMap((range) => {
      const [first = 0, last = first] = range
        .replace('U+', '')
        .split('-')
        .map((code) => Number.parseInt(code, 16));
      return Array.from({ length: last - first + 1 }, (_, at) => String.fromCodePoint(first + at));
    })
    .join('');

  const { weightBody, weightDisplay, stretchBody, stretchDisplay } = light.font;
  const files = {
    'archivo-latin-text': {
      // Up to the weight of the titles, as what is only strong is bold.
      wght: { min: Number(weightBody), max: Number(weightDisplay), default: Number(weightBody) },
      wdth: Number.parseFloat(stretchBody),
    },
    'archivo-latin-titles': {
      wght: Number(weightDisplay),
      wdth: Number.parseFloat(stretchDisplay),
    },
  };

  const whole = readFileSync(`${from}/files/archivo-latin-standard-normal.woff2`);
  for (const [name, variationAxes] of Object.entries(files)) {
    const font = await subsetFont(whole, letters, { targetFormat: 'woff2', variationAxes });
    writeFileSync(`${into}/${name}.woff2`, font);
  }
  // The licence asks to go with every copy.
  copyFileSync(`${from}/LICENSE`, `${into}/LICENSE`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await makeFonts('src/client/design/fonts');
}
