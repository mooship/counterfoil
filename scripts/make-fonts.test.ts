import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { dark } from '../src/client/design/themes/dark.ts';
import { light } from '../src/client/design/themes/light.ts';
import { makeFonts } from './make-fonts.ts';

const committed = 'src/client/design/fonts';

test.for([
  ['light', light],
  ['dark', dark],
] as const)('the style sheet declares the widths and weights of the %s theme', ([, theme]) => {
  const { weightBody, weightDisplay, stretchBody, stretchDisplay } = theme.font;
  const faces = readFileSync(`${committed}/archivo.css`, 'utf8').split('@font-face').slice(1);
  const declared = faces.map((face) => {
    const of = (property: string) => new RegExp(`font-${property}: ([^;]+);`).exec(face)?.[1];
    return `${of('weight')} at ${of('stretch')}`;
  });

  expect(new Set(declared)).toEqual(
    new Set([
      `${weightBody} ${weightDisplay} at ${stretchBody}`,
      `${weightDisplay} at ${stretchDisplay}`,
    ]),
  );
});

// Or a theme or the font can change while the files stay as they were.
test('the committed files are what `pnpm fonts` makes now', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-fonts-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));

  await makeFonts(folder);

  for (const name of ['archivo-latin-text.woff2', 'archivo-latin-titles.woff2', 'LICENSE']) {
    const fresh = readFileSync(join(folder, name));
    expect(fresh.equals(readFileSync(`${committed}/${name}`)), name).toBe(true);
  }
});
