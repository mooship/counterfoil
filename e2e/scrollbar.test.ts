/*
 * A headless browser is started with its scrollbars over the page, where nothing can be seen to
 * move. Here Chromium keeps them beside it, as it does on a desktop.
 */
import { expect, seedSession, test } from './test-setup.ts';

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('a scrollbar that comes does not move a wide page, and a narrow window keeps its width', async ({
  page,
  context,
  instance,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can be given scrollbars that take room.');
  await seedSession(context, instance);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 1, name: 'Stubs' });
  await expect(page.getByText('Your library is empty')).toBeVisible();
  const before = await heading.boundingBox();

  // As a library that arrives, which is longer than the screen.
  // As strings, since these run in the page and the journeys are not typed for one.
  const room = () => page.evaluate<number>('innerWidth - document.documentElement.clientWidth');
  const lengthen = () => page.evaluate("document.body.style.minHeight = '300vh'");
  await lengthen();

  expect(await room()).toBeGreaterThan(0);
  expect(await heading.boundingBox()).toEqual(before);

  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate("document.body.style.minHeight = ''");
  await expect.poll(room).toBe(0);
});
