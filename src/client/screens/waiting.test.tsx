import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import type { Change } from '../offline/change.ts';
import { sendable } from '../offline/queue-order.ts';
import { flush } from '../offline/send.ts';
import {
  button,
  edit,
  entry,
  hearFromTab,
  id,
  lamp,
  left,
  open,
  queued,
  refusal,
  reset,
  returnToApp,
  type Screen,
  serve,
  viewing,
} from '../offline/test-setup.ts';

/* What the page of what waits says, and what the notice above every page does. */

beforeEach(() => page.viewport(430, 900));
afterEach(async () => {
  await reset();
  localStorage.clear();
});

const shows = (screen: Screen, text: string | RegExp) =>
  expect.element(screen.getByText(text)).toBeVisible();
const refused = { refusal: { code: 'title_exists', message: '' } };
const tide = { ...lamp, name: 'Tide Table' };

/** A title that was refused, and a viewing of it that waits behind it. */
async function leftBehind() {
  const title = await left('add', { kind: 'film', name: 'Tide Table' }, refused, tide);
  await left('log', { viewings: [{ titleId: title.id }] }, {}, title.about as never);
  return title;
}

test('what waits behind a change that needs the owner is not among what can be sent', async () => {
  const title = await leftBehind();
  const all = await queued();
  const [, log] = all as [Change, Change];
  const after = { ...log, id: id(700), body: { viewings: [] } } as Change;
  const other = { ...after, id: id(701), about: lamp } as Change;

  expect(sendable([...all, after, other]).map((change) => change.id)).toEqual([other.id]);
  expect(sendable([{ ...(all[0] as Change), refusal: null }, log])).toHaveLength(2);
  expect(title.refusal).toBeTruthy();
});

describe('sending now', () => {
  test('is not offered, and blames no server, where all that waits is behind a refused change', async () => {
    serve();
    await leftBehind();
    const { screen } = await open('/waiting');

    await shows(screen, /Waits for another change/);

    expect(button(screen, 'Send now').elements()).toEqual([]);
  });

  test('that ends in a refusal does not say that the server could not be reached', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const title = await left('add', { kind: 'film', name: 'Tide Table' }, {}, tide);
    await left('log', { viewings: [{ titleId: title.id }] }, {}, title.about as never);
    const { screen, queryClient } = await open('/waiting');
    await expect.element(button(screen, 'Send now')).toBeVisible();
    // What the app tries by itself at the start is over.
    await flush(queryClient);
    server.write = () => refusal('title_exists');

    // In the page, as a real press first gives the window the focus, which sends by itself.
    (button(screen, 'Send now').element() as HTMLElement).click();

    await shows(screen, /Waits for another change/);
    await expect.element(button(screen, 'Send now')).not.toBeInTheDocument();
    expect(screen.getByText(/could not be reached/).elements()).toEqual([]);
    await expect.element(screen.getByRole('heading', { name: 'Not saved yet' })).toHaveFocus();
  });

  test('says what went wrong only until what waits has changed', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    await left('log', viewing);
    const { screen } = await open('/waiting');
    await button(screen, 'Send now').click();
    await shows(screen, /could not be reached/);
    expect(server.sent.length).toBeGreaterThan(0);

    await left('want', { stubs: [{ titleId: id(1), status: 'want', seen: null }] });
    hearFromTab();

    await shows(screen, 'Add to Up next');
    await expect.element(screen.getByText(/could not be reached/)).not.toBeInTheDocument();
  });
});

describe('a conflict', () => {
  const conflict = { refusal: { code: 'conflict', message: '' } };

  test('says which viewing it is about, by its season and its day', async () => {
    const seen = entry(1, 'The Lamp Room', 7);
    Object.assign(seen.title, { kind: 'series' });
    Object.assign(seen.viewings[0] as object, { seasonNumber: 2 });
    serve({ entries: [seen] });
    await left('edit', edit, conflict);

    const { screen } = await open('/waiting');

    await shows(screen, 'Viewing: Season 2, 1 December 2026');
  });

  test('says so of a viewing whose day is not known', async () => {
    const seen = entry(1, 'The Lamp Room', 7);
    Object.assign(seen.viewings[0] as object, { watchedOn: null, datePrecision: 'unknown' });
    serve({ entries: [seen] });
    await left('edit', edit, conflict);

    const { screen } = await open('/waiting');

    await shows(screen, 'Viewing: Date not known');
  });

  test('about a deletion offers to delete it anyway, or to keep the viewing', async () => {
    const server = serve({ entries: [entry(1, 'The Lamp Room', 7)] });
    const { rating: _, ...which } = edit;
    await left('delete', which, conflict);
    const { screen } = await open('/waiting');
    await expect.element(button(screen, 'Keep the viewing')).toBeVisible();
    expect(button(screen, 'Keep mine').elements()).toEqual([]);

    await button(screen, 'Delete it anyway').click();

    await shows(screen, /Nothing is waiting/);
    expect(server.sent).toMatchObject([
      { request: 'DELETE /api/viewings', body: { viewingId: id(201), seen: { version: 7 } } },
    ]);
  });
});

test('buttons that are there once in each row are described by the title and what was done', async () => {
  serve({ entries: [entry(1, 'The Lamp Room', 7)] });
  await left('edit', edit, { refusal: { code: 'conflict', message: '' } });
  const title = { ...lamp, titleId: id(50) as never };
  await left(
    'add',
    { kind: 'film', name: 'Tide Table' },
    {
      refusal: { code: 'title_exists', message: '', title },
    },
    tide,
  );
  await left('log', viewing, { refusal: { code: 'internal_odd', message: 'Odd.' } });
  const { screen } = await open('/waiting');
  await expect.element(button(screen, 'Keep mine')).toBeVisible();

  const said: [string, string][] = [
    ['Keep mine', 'The Lamp Room Correct a viewing'],
    ['Keep what is in the library', 'The Lamp Room Correct a viewing'],
    ['Use the one in your library', 'Tide Table Add this title'],
    ['It is a different one', 'Tide Table Add this title'],
    ['Send again', 'The Lamp Room Log a viewing'],
  ];
  for (const [name, words] of said) {
    await expect.element(button(screen, name)).toHaveAccessibleDescription(words);
  }
});

test('all that can be done about a refused title is one group', async () => {
  serve();
  await left(
    'add',
    { kind: 'film', name: 'Tide Table' },
    {
      refusal: { code: 'title_exists', message: '', title: lamp },
    },
    tide,
  );
  const { screen } = await open('/waiting');
  const names = ['Use the one in your library', 'It is a different one', /^Remove/];
  await expect.element(button(screen, 'It is a different one')).toBeVisible();

  const groups = names.map((name) => button(screen, name).element().parentElement);

  expect(new Set(groups)).toHaveLength(1);
});

test('a row leads to its title, but not one of another library', async () => {
  const server = serve({ write: () => refusal('internal', 500) });
  await left('log', viewing);
  await left('log', viewing, { library: 'other' }, { ...lamp, name: 'Silt' });
  const { screen, history } = await open('/waiting');
  await shows(screen, 'Silt');
  expect(screen.getByRole('link', { name: 'Silt' }).elements()).toEqual([]);
  await expect.poll(() => server.sent).not.toHaveLength(0);

  await screen.getByRole('link', { name: 'The Lamp Room' }).click();

  await expect.poll(() => history.location.pathname).toBe(`/titles/${id(1)}`);
});

describe('the notice', () => {
  test('is not repeated on the page that it leads to', async () => {
    serve({ write: () => refusal('internal', 500) });
    await left('log', viewing);
    const { screen } = await open();
    await shows(screen, '1 change is waiting to be sent.');

    await screen.getByRole('link', { name: 'See what waits' }).click();

    await expect.element(screen.getByRole('heading', { name: 'Not saved yet' })).toBeVisible();
    await expect
      .element(screen.getByRole('link', { name: 'See what waits' }))
      .not.toBeInTheDocument();
    // Still read out when it changes, but not drawn.
    const said = screen.getByText('1 change is waiting to be sent.').element();
    expect(getComputedStyle(said.parentElement as Element).clipPath).toBe('inset(50%)');
  });

  test('says once that all was sent, in the status that was there before', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    await left('log', viewing);
    const { screen } = await open();
    await shows(screen, '1 change is waiting to be sent.');
    const status = screen.getByText('1 change is waiting to be sent.').element().closest('[role]');
    server.write = () => undefined;

    returnToApp();

    await shows(screen, 'Everything that was waiting has been sent.');
    expect(status?.textContent).toBe('Everything that was waiting has been sent.');
    expect(status?.isConnected).toBe(true);
    await screen.getByRole('link', { name: 'Settings' }).click();
    await expect
      .element(screen.getByText('Everything that was waiting has been sent.'))
      .not.toBeInTheDocument();
    await screen.getByRole('link', { name: 'Stubs', exact: true }).click();
    await shows(screen, 'The Lamp Room');
    expect(screen.getByText('Everything that was waiting has been sent.').elements()).toEqual([]);
  });

  test('does not say that a change was sent that was only removed', async () => {
    serve();
    await left('add', { kind: 'film', name: 'Tide Table' }, refused, tide);
    const { screen } = await open('/waiting');
    await button(screen, /^Remove: Add this title/).click();

    await screen.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();

    await shows(screen, /Nothing is waiting/);
    expect(screen.getByText('Everything that was waiting has been sent.').elements()).toEqual([]);
  });
});

test('the sheet about signing out does not open with what went wrong the last time', async () => {
  const server = serve({ write: () => refusal('internal', 500) });
  await left('log', viewing);
  const { screen } = await open('/settings');
  await shows(screen, '1 change is waiting to be sent.');
  server.isDown = true;
  await button(screen, 'Sign out').click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Sign out anyway' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/reached/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog).not.toBeInTheDocument();

  await button(screen, 'Sign out').click();

  await expect.element(dialog.getByText(/not sent yet/)).toBeVisible();
  await expect.element(dialog.getByRole('alert')).toHaveTextContent('');
});

test('the page of a session that has ended says how many changes are on the device', async () => {
  const server = serve();
  await left('log', viewing);
  await left('edit', edit);
  server.passkey = null;

  const { screen } = await open();

  await shows(screen, '2 changes are only on this device, and not in your library yet.');
});
