/*
 * Draws the PNG icons of the installed app from public/icon.svg, with the browser that the tests
 * already have. Run `pnpm icons` after changing the drawing, and commit what it writes.
 */
import { readFileSync } from 'node:fs';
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

const drawing = `data:image/svg+xml,${encodeURIComponent(readFileSync('public/icon.svg', 'utf8'))}`;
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
await browser.close();
