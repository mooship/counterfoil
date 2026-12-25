/*
 * Draws the PNG icons of the installed app from stub.svg, and favicon.ico from public/icon.svg,
 * which is drawn for small sizes, with the browser that the tests already have. Run `pnpm icons`
 * after changing a drawing, and commit what it writes.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

/** The light theme's `ink`, on which the stock stands out on a light and a dark home screen. */
const background = '#14211D';

/**
 * `width` is how much of the icon the drawing's box takes. A maskable icon may be cut to a circle
 * of two fifths of its width, which a smaller drawing stays inside.
 */
const icons = [
  { file: 'icons/icon-192.png', size: 192, width: 0.78 },
  { file: 'icons/icon-512.png', size: 512, width: 0.78 },
  { file: 'icons/maskable-512.png', size: 512, width: 0.7 },
  { file: 'apple-touch-icon.png', size: 180, width: 0.78 },
];

const asAddress = (file: string) =>
  `data:image/svg+xml,${encodeURIComponent(readFileSync(file, 'utf8'))}`;
const drawing = asAddress('scripts/pwa/stub.svg');
const browser = await chromium.launch();
for (const { file, size, width } of icons) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    colorScheme: 'light',
  });
  await page.setContent(
    `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${background}">` +
      `<img src="${drawing}" style="width:${width * 100}%">`,
  );
  await page.screenshot({ path: `public/${file}` });
  await page.close();
}
/**
 * An .ico of PNG pictures: a header of 6 bytes, 16 for each picture, saying its size, its bits to
 * a pixel and where it is, and then the pictures.
 */
function ico(pictures: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + pictures.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pictures.length, 4);
  let at = header.length;
  for (const [index, { size, png }] of pictures.entries()) {
    const entry = 6 + index * 16;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(at, entry + 12);
    at += png.length;
  }
  return Buffer.concat([header, ...pictures.map(({ png }) => png)]);
}

const pictures = [];
for (const size of [16, 32, 48]) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    colorScheme: 'light',
  });
  await page.setContent(
    `<body style="margin:0"><img src="${asAddress('public/icon.svg')}" style="display:block;width:${size}px">`,
  );
  pictures.push({ size, png: await page.screenshot({ omitBackground: true }) });
  await page.close();
}
writeFileSync('public/favicon.ico', ico(pictures));
await browser.close();
