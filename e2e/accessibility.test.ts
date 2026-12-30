/*
 * What SPEC.md 11.1 asks of every screen, of the built app in each engine: nothing that axe
 * finds in either theme, and at 320 pixels with text at 200% nothing off the side, no word of a
 * control cut in two and no target under 44 pixels. ACCESSIBILITY.md says what this leaves out.
 * The signed-in request to connect is checked by the component tests of the consent page.
 */
import type { Page } from '@playwright/test';
import axe from 'axe-core';
import { owner } from '#application/in-memory/use-cases.ts';
import { expect, type Instance, seedSession, startSecureInstance, test } from './test-setup.ts';

/**
 * Base UI's dialogs have these at their ends to keep the focus in. In WebKit on an Apple device
 * one is a button without a name, so that VoiceOver's cursor can be caught: it sends the focus
 * back at once. Only a person with VoiceOver can tell whether it is heard.
 */
const FOCUS_GUARD = '[data-base-ui-focus-guard]';

// A string, since it runs in the page and the journeys are not typed for one.
const FAULTS = `(() => {
  const faults = [];
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width) faults.push('the page scrolls sideways');
  const root = document.querySelector('[role="dialog"]') ?? document.body;
  if (root.scrollWidth > root.clientWidth + 1) faults.push('something is off the side');
  const shown = (element) => element.checkVisibility({ visibilityProperty: true })
    && element.getBoundingClientRect().width > 2;
  const named = (element) => element.tagName + ' ' + element.textContent.trim().slice(0, 40);
  for (const control of root.querySelectorAll('button, select, input, a[href], label')) {
    if (!shown(control)) continue;
    const texts = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
    // A title's name is the owner's, and may hold a word of any length.
    for (let text; !control.closest('article') && (text = texts.nextNode());) {
      if (!shown(text.parentElement)) continue;
      for (const word of text.data.matchAll(/\\p{L}+/gu)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)));
        if (lines.size > 1) faults.push('broken word: ' + word[0]);
      }
    }
    // A link in a line of words is as high as the words.
    if (control.tagName === 'LABEL' || getComputedStyle(control).display === 'inline') continue;
    const target = control.matches('[type="radio"], [type="checkbox"]')
      ? control.closest('label') ?? control : control;
    const box = target.getBoundingClientRect();
    if (box.width < 43.9 || box.height < 43.9) faults.push('small target: ' + named(control));
  }
  return faults;
})()`;

async function isSound(page: Page, where: string) {
  await page.evaluate(axe.source);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const found = await page.evaluate<string[]>(
      `axe.run({ exclude: ['${FOCUS_GUARD}'] }).then(({ violations }) =>
        violations.flatMap(({ id, nodes }) => nodes.map((node) => id + ' ' + node.target)))`,
    );
    expect(found, `${where}, ${colorScheme}`).toEqual([]);
  }
  const size = page.viewportSize() ?? { width: 393, height: 659 };
  await page.setViewportSize({ width: 320, height: 640 });
  // As a reader's own setting of the text size would, for all that is sized by it.
  for (const fontSize of ['100%', '200%']) {
    await page.evaluate(`document.documentElement.style.fontSize = '${fontSize}'`);
    await expect
      .poll(() => page.evaluate<string[]>(FAULTS), { message: `${where} at ${fontSize}` })
      .toEqual([]);
  }
  await page.evaluate(`document.documentElement.style.fontSize = ''`);
  await page.setViewportSize(size);
}

/** A library with something of each kind that a screen draws. */
async function seedLibrary({ library, database }: Instance) {
  const add = async (kind: 'film' | 'series', name: string) => {
    await library.add({ kind, name, year: 2001, isDifferent: true }, owner);
    const id = await database
      .prepare('SELECT id FROM titles WHERE name = ?')
      .bind(name)
      .first<string>('id');
    if (!id) throw new Error('There is no title');
    return id;
  };
  const film = await add('film', 'Invented Lantern');
  const series = await add('series', 'Invented Harbour');
  const wanted = await add('film', '千と千尋の神隠し');
  const suggested = await add('film', 'Invented Meadow');
  await library.log([{ titleId: film, rating: 7, reaction: 'Slow, and worth it.' }], owner);
  await library.log([{ titleId: series, seasonNumber: 1, resultingStatus: 'watching' }], owner);
  await library.log([{ titleId: wanted, resultingStatus: 'want' }], owner);
  await library.suggest([{ titleId: suggested, reason: 'Because you liked quiet films.' }]);
  await library.rule({ kind: 'avoid', text: 'Nothing with a long dream sequence' }, owner);
  return { film, series };
}

/** A page of the app, once what it says is there. */
async function arrive(page: Page, path: string, shows: string) {
  await page.goto(path);
  await expect(page.getByText(shows).first()).toBeVisible();
}

test.use({ viewport: { width: 393, height: 659 } });

test('the screens of a library', async ({ page, context, instance }) => {
  test.slow();
  await seedSession(context, instance);
  await arrive(page, '/', 'Your library is empty');
  await isSound(page, 'an empty library');
  const { film, series } = await seedLibrary(instance);
  for (const [path, shows] of [
    ['/', 'Invented Lantern'],
    ['/up-next', 'Because you liked quiet films.'],
    [`/titles/${film}`, 'Slow, and worth it.'],
    [`/titles/${series}`, 'Invented Harbour'],
    ['/settings', 'Change time zone'],
    ['/settings/taste-rules', 'Nothing with a long dream sequence'],
    ['/settings/activity', 'Invented Meadow'],
    ['/settings/apps', 'No app is connected'],
    ['/settings/passkeys', 'Seeded'],
    ['/settings/export', 'Everything'],
    ['/settings/import', 'empty library'],
    ['/settings/about', 'Wikidata'],
    ['/settings/delete', 'What goes'],
  ] as const) {
    await arrive(page, path, shows);
    await isSound(page, path);
  }
});

test('the sheets that log and filter', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  await seedLibrary(instance);
  await arrive(page, '/', 'Invented Lantern');
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByRole('dialog').getByRole('checkbox').first()).toBeVisible();
  await isSound(page, 'filters');

  await page.goto('/add');
  const form = page.getByRole('dialog', { name: 'Add a title' });
  await form.getByLabel('Title').fill('Invented Zebra');
  await form.getByRole('button', { name: 'Add “Invented Zebra” by hand' }).click();
  await isSound(page, 'a title by hand');
  await form.getByRole('button', { name: 'I’ve seen it' }).click();
  await form.getByRole('radiogroup', { name: 'Rating' }).getByText('6', { exact: true }).click();
  await form.getByText('Pick a date').click();
  await expect(form.getByLabel('Date watched')).toBeVisible();
  await isSound(page, 'the form to log a viewing');
});

test('a date that the keyboard is in has a ring round it', async ({
  page,
  context,
  instance,
  browserName,
}) => {
  await seedSession(context, instance);
  const { film } = await seedLibrary(instance);
  await arrive(page, `/titles/${film}`, 'Slow, and worth it.');
  await page.getByRole('button', { name: 'Watched it again' }).click();
  const form = page.getByRole('dialog', { name: 'Log a viewing' });
  await form.getByText('Pick a date').click();
  const date = form.getByLabel('Date watched');
  // WebKit on a computer keeps Tab for fields, and takes Alt with it to every control.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(date).toBeFocused();

  await expect(date).toHaveCSS('outline-style', 'solid');
});

test('setup and sign-in', async ({ page }) => {
  await arrive(page, '/setup', 'Setup token');
  await isSound(page, 'setup');
  await arrive(page, '/', 'Sign in with your passkey');
  await isSound(page, 'sign-in');
});

test('the request of an app to connect, to someone signed out', async ({ page, context }) => {
  const secure = await startSecureInstance(context);
  const redirect = 'http://127.0.0.1:1/callback';
  const registered = await secure.fetch(`${secure.origin}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Example assistant',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    }),
  });
  const { client_id: client } = (await registered.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: client,
    redirect_uri: redirect,
    state: 'abc',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    scope: 'library:read library:write',
    resource: `${secure.origin}/mcp`,
  });
  await arrive(page, `${secure.origin}/authorize?${query}`, 'Sign in to see which one');

  await isSound(page, 'consent, signed out');

  await secure.close();
});
