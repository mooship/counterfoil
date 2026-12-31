import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../../app.tsx';
import '../../design/global.css.ts';
import { createAppRouter } from '../../frame/routes.tsx';
import { m } from '../../paraglide/messages.js';
import { createQueryClient } from '../../server/queries.ts';

const bytes = new Uint8Array([1]).buffer;
const proof = {
  id: 'AQ',
  rawId: bytes,
  type: 'public-key',
  response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
  getClientExtensionResults: () => ({}),
} as unknown as Credential;

const usePasskey = () => vi.spyOn(navigator.credentials, 'get').mockResolvedValue(proof);

type Body = Record<string, unknown>;
type Answer = Response | Promise<Response>;

const refuse = (status: number, code: string) =>
  Response.json({ error: { code, message: 'No.' } }, { status });
const lost = () => Promise.reject(new TypeError('Failed to fetch'));

type State = { isLibraryEmpty: boolean; waiting: string | null; finished: string | null };

/** A server with an empty library, which can be told to answer some requests otherwise. */
function serve(over: Partial<State> = {}) {
  const state: State = { isLibraryEmpty: true, waiting: null, finished: null, ...over };
  const sent: { route: string; body: Body }[] = [];
  /** The next answers of a route, before it is itself again. */
  const instead: Record<string, ((body: Body) => Answer | undefined)[]> = {};
  const summary = {
    exportedAt: '2026-12-24T10:00:00.000Z',
    counts: {},
    timeZone: null as string | null,
    isOverDailyWrites: false,
  };
  const routes: Record<string, (body: Body) => Answer> = {
    'GET /api/import': () => Response.json(state),
    'POST /api/import': ({ counts }) => {
      state.waiting = 'an-import';
      summary.counts = counts as object;
      return Response.json({ id: 'an-import' });
    },
    'POST /api/import/part': () => new Response(null, { status: 204 }),
    'POST /api/import/check': () => Response.json(summary),
    'POST /api/import/options': () => Response.json({ options: { challenge: 'AAAA' } }),
    'POST /api/import/finish': () => {
      Object.assign(state, done);
      return new Response(null, { status: 204 });
    },
    'DELETE /api/import': ({ id }) => {
      if (state.waiting === id) state.waiting = null;
      return new Response(null, { status: 204 });
    },
  };
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const route = `${init.method ?? 'GET'} ${new URL(address, location.origin).pathname}`;
    const body = init.body ? JSON.parse(String(init.body)) : {};
    sent.push({ route, body });
    const other = instead[route]?.shift()?.(body);
    return other ?? routes[route]?.(body) ?? Response.json({ items: [], next: null });
  });
  const asked = () => sent.map(({ route }) => route).filter((route) => /\/api\/import/.test(route));
  return { state, summary, sent, asked, instead };
}

const done: State = { isLibraryEmpty: false, waiting: null, finished: 'an-import' };

// Everything here is invented.
const whole = {
  format: 'counterfoil-library',
  version: 1,
  exportedAt: '2026-12-24T10:00:00.000Z',
  preferences: null,
  titles: [{ id: 'one', name: 'Silt' }],
  stubs: [{ id: 'two' }],
  viewings: [],
  suggestions: [],
  tasteRules: [],
  changes: Array.from({ length: 3 }, (_, index) => ({ id: index, after: 'x'.repeat(20_000) })),
};
const fileName = 'counterfoil-library-2026-12-24.json';
const fileOf = (content: unknown) =>
  new File([typeof content === 'string' ? content : JSON.stringify(content)], fileName);

async function open() {
  const history = createMemoryHistory({ initialEntries: ['/settings/import'] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible();
  return { ...screen, history };
}

/** As the browser does once a file has been picked in its own dialogue. */
async function choose(content: unknown) {
  await expect.element(page.getByRole('button', { name: /^Choose/ })).toBeVisible();
  // Where it is once the browser's dialogue has closed.
  (page.getByRole('button', { name: /^Choose/ }).element() as HTMLElement).focus();
  const input = document.querySelector<HTMLInputElement>('input[type=file]');
  const picked = new DataTransfer();
  picked.items.add(fileOf(content));
  if (!input) throw new Error('There is nowhere to put a file');
  input.files = picked.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const button = (name: string) => page.getByRole('button', { name, exact: true });
const alert = (hasText: string | RegExp = /./) => page.getByRole('alert').filter({ hasText });
const checked = () => page.getByText('Nothing has been imported yet.', { exact: false });

beforeEach(async () => {
  await page.viewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
});

test('a file is checked in parts, shown, and imported only after a yes and a passkey', async () => {
  const { sent, asked, summary } = serve();
  summary.timeZone = 'Pacific/Port_Moresby';
  const passkey = usePasskey();
  await open();

  await choose(whole);
  await expect.element(checked()).toBeVisible();

  const [start, ...rest] = sent.filter(({ route }) => route.startsWith('POST /api/import'));
  expect(start?.body).toEqual({
    about: { format: whole.format, version: 1, exportedAt: whole.exportedAt, preferences: null },
    counts: { titles: 1, stubs: 1, viewings: 0, suggestions: 0, tasteRules: 0, changes: 3 },
  });
  expect(rest.slice(0, -1).map(({ body }) => body)).toEqual([
    { id: 'an-import', number: 1, list: 'titles', records: whole.titles },
    { id: 'an-import', number: 2, list: 'stubs', records: whole.stubs },
    { id: 'an-import', number: 3, list: 'changes', records: whole.changes.slice(0, 2) },
    { id: 'an-import', number: 4, list: 'changes', records: whole.changes.slice(2) },
  ]);
  const terms = document.querySelectorAll('dl > div');
  expect([...terms].map((term) => term.textContent)).toContain('Changes in Activity3');
  await expect
    .element(page.getByText('Your time zone becomes Pacific/Port Moresby.'))
    .toBeVisible();
  expect(page.getByText('Cloudflare', { exact: false }).elements()).toEqual([]);
  expect(passkey).not.toHaveBeenCalled();
  expect(asked()).not.toContain('POST /api/import/finish');

  await button('Import library').click();

  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
  await expect.element(page.getByRole('link', { name: 'See your stubs' })).toBeVisible();
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
  expect(sent.find(({ route }) => route.endsWith('/finish'))?.body).toEqual({
    id: 'an-import',
    proof: expect.any(Object),
  });
  expect(passkey).toHaveBeenCalledOnce();
});

test('that a file takes more than a day of writes is said before the import', async () => {
  serve().summary.isOverDailyWrites = true;
  await open();

  await choose(whole);

  await expect.element(page.getByText('until midnight UTC', { exact: false })).toBeVisible();
  await expect.element(page.getByText('needs a paid plan', { exact: false })).toBeVisible();
  // Only what it is about stands out, as all of it in bold is hard to read.
  const strong = [...document.querySelectorAll('strong')].map(({ textContent }) => textContent);
  expect(strong).toEqual([expect.stringMatching(/^This file needs more than [^.]*\.$/)]);
});

test('a library with something in it takes no file, and the page says why', async () => {
  serve({ isLibraryEmpty: false });
  await open();

  await expect
    .element(page.getByText('There is something in your library', { exact: false }))
    .toBeVisible();
  expect(page.getByRole('button', { name: /^Choose/ }).elements()).toEqual([]);
});

test.for([
  ['{"format":"counterfoil-library","version":1,"titles":[{"id', 'incomplete or was edited'],
  ['Title,Kind', 'not a library file from Counterfoil'],
  ['null', 'not a library file from Counterfoil'],
  ['[]', 'not a library file from Counterfoil'],
  [{ titles: [] }, 'not a library file from Counterfoil'],
] as const)('%j is refused with nothing sent', async ([content, why]) => {
  const { asked } = serve();
  await open();

  await choose(content);

  await expect.element(alert(why)).toBeVisible();
  expect(asked().filter((route) => route.startsWith('POST'))).toEqual([]);
  await expect.element(button('Choose file')).toBeVisible();
});

test('a field that this version does not know is named to the server, which refuses it', async () => {
  const { sent, instead } = serve();
  instead['POST /api/import'] = [() => refuse(400, 'import_too_new')];
  await open();

  await choose({ ...whole, version: 2, moods: [{ id: 'long' }], toString: 'odd' });

  await expect.element(alert('from a newer version')).toBeVisible();
  const start = sent.find(({ route }) => route === 'POST /api/import');
  expect(start?.body['about']).toMatchObject({ version: 2, moods: [], toString: 'odd' });
});

test('a file that does not fit together is refused, and another can be chosen', async () => {
  const { instead, state } = serve();
  instead['POST /api/import/check'] = [() => refuse(400, 'import_damaged')];
  await open();

  await choose(whole);
  await expect.element(alert('nothing was imported')).toBeVisible();
  expect(button('Import library').elements()).toEqual([]);
  expect(state.waiting).toBeNull();

  await choose(whole);
  await expect.element(checked()).toBeVisible();
  expect(alert().elements()).toEqual([]);
});

test('a part that is lost on the way is sent again under its own number', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { sent, instead } = serve();
  instead['POST /api/import/part'] = [() => undefined, lost];
  await open();
  await choose(whole);

  const parts = () => sent.filter(({ route }) => route.endsWith('/part'));
  const retrying = page.getByText('Connection lost. Trying again.');
  while (parts().length < 2 || retrying.elements().length === 0) {
    await new Promise(requestAnimationFrame);
  }
  vi.advanceTimersByTime(1_000);
  await expect.element(checked()).toBeVisible();

  expect(parts().map(({ body }) => body['number'])).toEqual([1, 2, 2, 3, 4]);
});

test('without the passkey nothing is imported, and it can be tried again', async () => {
  const { asked } = serve();
  const passkey = usePasskey().mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
  await open();
  await choose(whole);

  await button('Import library').click();
  await expect.element(alert('No passkey was used')).toBeVisible();
  expect(asked()).not.toContain('POST /api/import/finish');

  passkey.mockResolvedValue(proof);
  await button('Import library').click();
  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
});

test('an import whose answer was lost is not taken for a failure', async () => {
  const { instead, state } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      Object.assign(state, done);
      return lost();
    },
  ];
  await open();
  await choose(whole);

  await button('Import library').click();

  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
});

const unclear = 'may or may not have been imported';

test('an import that did not get through is not called one, and can be tried again', async () => {
  const { instead } = serve();
  const passkey = usePasskey();
  instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);

  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  await button('Import library').click();
  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
  expect(passkey).toHaveBeenCalledTimes(2);
});

test('while that is not known, nothing on the page says that nothing was imported', async () => {
  const { instead, state } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      instead['GET /api/import'] = [lost];
      Object.assign(state, done);
      return lost();
    },
  ];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();
  expect(page.getByText(/Nothing (has been|was) imported/).elements()).toEqual([]);

  await button('Cancel').click();

  await expect
    .element(page.getByText('Your file was imported before you cancelled.', { exact: false }))
    .toBeVisible();
  await expect.element(page.getByRole('link', { name: 'See your stubs' })).toBeVisible();
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
  expect(page.getByText(/Nothing (has been|was) imported/).elements()).toEqual([]);
});

test('Cancel says that nothing was imported once the server has said so', async () => {
  const { instead, state } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  await button('Cancel').click();

  await expect.element(page.getByText('Cancelled. Nothing was imported.')).toBeVisible();
  expect(state.waiting).toBeNull();
});

test('Cancel says nothing of what it could not find out, and can be pressed again', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [lost];
  instead['DELETE /api/import'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  await button('Cancel').click();
  await expect.element(button('Cancel')).not.toHaveAttribute('aria-disabled');
  await expect.element(alert(unclear)).toBeVisible();
  expect(page.getByText(/Nothing (has been|was) imported/).elements()).toEqual([]);

  await button('Cancel').click();
  await expect.element(page.getByText('Cancelled. Nothing was imported.')).toBeVisible();
});

test.for([
  ['the passkey is dismissed', 'No passkey was used'],
  ['what to sign cannot be fetched', 'could not be reached'],
  ['the server fails before it can be asked to import', unclear],
] as const)('it stays unclear when, on the next try, %s', async ([how, why]) => {
  const { instead, state } = serve();
  const passkey = usePasskey();
  instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  if (how.includes('dismissed')) {
    passkey.mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
  } else {
    const failing = how.includes('fails') ? () => refuse(500, 'internal') : lost;
    instead['POST /api/import/options'] = [failing];
  }
  await button('Import library').click();
  await expect.element(button('Import library')).not.toHaveAttribute('aria-disabled');
  await expect.element(alert(why)).toBeVisible();
  expect(page.getByText(/Nothing (has been|was) imported/).elements()).toEqual([]);

  // The first request was with the server all along.
  Object.assign(state, done);
  await button('Cancel').click();

  await expect
    .element(page.getByText('Your file was imported before you cancelled.', { exact: false }))
    .toBeVisible();
});

test('another file is taken only once it is known what became of the first', async () => {
  const { instead, state, asked } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      instead['GET /api/import'] = [lost, lost];
      Object.assign(state, done);
      return lost();
    },
  ];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  await choose(whole);
  await expect.element(button('Choose another file')).not.toHaveAttribute('aria-disabled');
  await expect.element(alert(unclear)).toBeVisible();
  await choose(whole);

  await expect
    .element(page.getByText('Your first file was imported after all.', { exact: false }))
    .toBeVisible();
  expect(asked().filter((route) => route === 'POST /api/import')).toHaveLength(1);
  expect(page.getByText(/nothing (has been|was) imported/i).elements()).toEqual([]);
});

test('another file is checked if the first was not imported', async () => {
  const { instead, asked } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();

  await choose(whole);

  await expect.element(checked()).toBeVisible();
  expect(alert().elements()).toEqual([]);
  // The server’s copy of the first is gone before the second is sent.
  const starts = asked().filter((route) => /^(DELETE|POST) \/api\/import$/.test(route));
  expect(starts).toEqual(['POST /api/import', 'DELETE /api/import', 'POST /api/import']);
});

test('an answer from something in front of the server leaves it open', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [() => new Response('<h1>Timeout</h1>', { status: 524 })];
  await open();
  await choose(whole);

  await button('Import library').click();

  await expect.element(alert(unclear)).toBeVisible();
});

test.for([
  ['the import', 'POST /api/import/finish'],
  ['what to sign', 'POST /api/import/options'],
])('a server that fails at %s is not taken for a lost connection', async ([, route]) => {
  const { instead } = serve();
  usePasskey();
  instead[String(route)] = [() => refuse(500, 'internal'), () => refuse(500, 'internal')];
  await open();
  await choose(whole);

  for (let press = 0; press < 2; press += 1) {
    await button('Import library').click();
    await expect.element(alert('The server could not import the file.')).toBeVisible();
    await expect.element(alert('needs a paid plan')).toBeVisible();
    expect(alert(unclear).elements()).toEqual([]);
    await expect.element(button('Import library')).not.toHaveAttribute('aria-disabled');
  }
  await button('Import library').click();
  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
});

test('a server that fails, and then cannot be asked, leaves it open', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      instead['GET /api/import'] = [lost];
      return refuse(500, 'internal');
    },
  ];
  await open();
  await choose(whole);

  await button('Import library').click();

  await expect.element(alert(unclear)).toBeVisible();
});

test('pressing again tells that it was imported after all, without the passkey', async () => {
  const { instead, state } = serve();
  const passkey = usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      // Nothing gets through for a while.
      instead['GET /api/import'] = [lost, lost];
      Object.assign(state, done);
      return lost();
    },
  ];
  await open();
  await choose(whole);

  for (let press = 0; press < 2; press += 1) {
    await button('Import library').click();
    await expect.element(alert(unclear)).toBeVisible();
    await expect.element(button('Import library')).not.toHaveAttribute('aria-disabled');
  }
  await button('Import library').click();

  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
  expect(passkey).toHaveBeenCalledOnce();
});

test('a library that another import filled is not taken for this one', async () => {
  const { instead, state } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      Object.assign(state, { ...done, finished: 'another' });
      return lost();
    },
    () => refuse(409, 'library_not_empty'),
  ];
  await open();
  await choose(whole);

  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();
  await button('Import library').click();

  await expect.element(page.getByText(cannotTell, { exact: false })).toBeVisible();
  expect(page.getByText('Done.', { exact: false }).elements()).toEqual([]);
  expect(claims()).toEqual([]);
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
});

const cannotTell = 'can no longer be told whether';
const claims = () =>
  page.getByText(/nothing (has been|was) imported|was imported before/i).elements();

/** An import that went through, and the server’s note of it gone, as after about a day. */
async function loseTheNote() {
  const served = serve();
  const passkey = vi.spyOn(navigator.credentials, 'get').mockResolvedValue(proof);
  served.instead['POST /api/import/finish'] = [
    () => {
      Object.assign(served.state, { ...done, finished: null });
      return lost();
    },
  ];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();
  return { ...served, passkey };
}

/** The next time the server is asked what became of the file, it waits to be let go. */
function holdTheAnswer({ instead, state }: ReturnType<typeof serve>) {
  const { promise, resolve } = Promise.withResolvers<void>();
  instead['GET /api/import'] = [() => promise.then(() => Response.json(state))];
  return resolve;
}

const asking = () => page.getByRole('status').filter({ hasText: 'Checking what happened' });
const violations = async () => (await axe.run(document.body)).violations.map(({ id }) => id);

/** A lost request to import, and then something else in a library that was empty. */
async function loseItAndAddATitle() {
  const served = serve();
  const passkey = vi.spyOn(navigator.credentials, 'get').mockResolvedValue(proof);
  served.instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();
  served.state.isLibraryEmpty = false;
  const times = (route: string) => served.asked().filter((each) => each === route).length;
  return { ...served, passkey, times };
}

test.for([
  [
    'Import library',
    () => button('Import library').click(),
    () => alert('so nothing was imported'),
  ],
  [
    'Cancel',
    () => button('Cancel').click(),
    () => page.getByText('Cancelled. Nothing was imported.'),
  ],
  ['Choose another file', () => choose(whole), () => alert('so nothing was imported')],
] as const)(
  'an import still waiting beside a library with something in it was not done, says %s',
  async ([pressed, press, said]) => {
    const { instead, state, passkey, times } = await loseItAndAddATitle();
    if (pressed === 'Choose another file') {
      instead['POST /api/import'] = [() => refuse(409, 'library_not_empty')];
    }

    await press();

    await expect.element(said()).toBeVisible();
    expect(page.getByText(cannotTell, { exact: false }).elements()).toEqual([]);
    expect(page.getByRole('link', { name: 'See your stubs' }).elements()).toEqual([]);
    await expect.poll(() => state.waiting).toBeNull();
    expect(times('DELETE /api/import')).toBe(1);
    expect(times('POST /api/import/finish')).toBe(1);
    expect(times('POST /api/import/options')).toBe(1);
    expect(passkey).toHaveBeenCalledOnce();
  },
);

test.for([
  ['Cancel', () => button('Cancel').click()],
  ['Choose another file', () => choose(whole)],
] as const)('%s still says so if the copy cannot be deleted', async ([, press]) => {
  const { instead } = await loseItAndAddATitle();
  instead['DELETE /api/import'] = [lost];
  instead['POST /api/import'] = [() => refuse(409, 'library_not_empty')];

  await press();

  await expect.element(page.getByText(/nothing was imported/i)).toBeVisible();
  expect(page.getByText(cannotTell, { exact: false }).elements()).toEqual([]);
});

test.for([
  ['Cancel', () => button('Cancel').click()],
  ['Choose another file', () => choose(whole)],
] as const)(
  'where to look, after %s, covers a library of only rules or activity',
  async ([, press]) => {
    await loseTheNote();

    await press();

    const message = page.getByText(cannotTell, { exact: false });
    await expect.element(message).toBeVisible();
    expect(message.element().textContent).toContain('taste rules');
    expect(message.element().textContent).toContain('Activity');
  },
);

test.for([
  ['Cancel', () => button('Cancel').click()],
  ['Import library', () => button('Import library').click()],
] as const)('nothing is claimed by %s once the note of the import is gone', async ([, press]) => {
  const { passkey, sent } = await loseTheNote();

  await press();

  await expect.element(page.getByText(cannotTell, { exact: false })).toBeVisible();
  expect(claims()).toEqual([]);
  await expect.element(page.getByRole('link', { name: 'See your stubs' })).toBeVisible();
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
  expect(sent.filter(({ route }) => route === 'DELETE /api/import')).toHaveLength(1);
  expect(passkey).toHaveBeenCalledOnce();
});

test('another file is not used once the note of the first import is gone', async () => {
  const { asked } = await loseTheNote();

  await choose(whole);

  await expect.element(page.getByText(cannotTell, { exact: false })).toBeVisible();
  await expect
    .element(page.getByText('your other file was not used', { exact: false }))
    .toBeVisible();
  expect(claims()).toEqual([]);
  expect(asked().filter((route) => route === 'POST /api/import')).toHaveLength(1);
});

test.for([
  ['light', 'Cancel'],
  ['dark', 'Choose another file'],
  ['light', 'Import library'],
] as const)('in %s, %s says that the server is being asked', async ([theme, pressed]) => {
  document.documentElement.setAttribute('data-theme', theme);
  const served = serve();
  usePasskey();
  served.instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);
  await button('Import library').click();
  await expect.element(alert(unclear)).toBeVisible();
  const answer = holdTheAnswer(served);

  if (pressed === 'Choose another file') await choose(whole);
  else await button(pressed).click();

  await expect.element(asking()).toBeVisible();
  expect(await violations()).toEqual([]);
  answer();
  await expect.poll(() => asking().elements()).toEqual([]);
});

test.for(['light', 'dark'])('what cannot be told is accessible in the %s theme', async (theme) => {
  document.documentElement.setAttribute('data-theme', theme);
  await loseTheNote();

  await button('Cancel').click();

  await expect.element(page.getByText(cannotTell, { exact: false })).toBeVisible();
  expect(await violations()).toEqual([]);
});

test('another file takes the place of one that was checked and never imported', async () => {
  const { asked } = serve();
  await open();
  await choose(whole);
  await expect.element(checked()).toBeVisible();

  await choose({ ...whole, titles: [] });

  await expect.element(page.getByText('Titles0')).toBeInTheDocument();
  await expect.element(checked()).toBeVisible();
  expect(alert().elements()).toEqual([]);
  expect(asked().filter((route) => route === 'POST /api/import')).toHaveLength(2);
  expect(asked()).not.toContain('POST /api/import/finish');
});

test('a connection that is lost for good while checking says that nothing was imported', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { sent, instead } = serve();
  instead['POST /api/import/part'] = [lost, lost, lost, lost];
  await open();
  await choose(whole);
  const parts = () => sent.filter(({ route }) => route.endsWith('/part')).length;
  // Past the longest wait, each time that there is one.
  while (parts() < 4) {
    await new Promise(requestAnimationFrame);
    vi.advanceTimersByTime(4_000);
  }

  await expect.element(alert('Nothing was imported. Choose the file again.')).toBeVisible();
});

test.for([
  ['the import is gone', 'POST /api/import/finish', 'import_gone'],
  ['the file is refused while it is checked', 'POST /api/import/check', 'import_damaged'],
] as const)('focus goes to the choice of a file when %s', async ([, route, code]) => {
  const { instead, asked } = serve();
  usePasskey();
  let give = (_: Response) => {};
  instead[route] = [
    () =>
      new Promise<Response>((resolve) => {
        give = resolve;
      }),
  ];
  await open();
  await choose(whole);
  const pressed = route.endsWith('/check') ? button('Cancel') : button('Import library');
  await expect.element(pressed).toBeVisible();
  if (route.endsWith('/check')) (pressed.element() as HTMLElement).focus();
  else await pressed.click();
  await expect.poll(asked).toContain(route);

  give(refuse(400, code));

  await expect.element(alert()).toBeVisible();
  await expect.element(button('Choose file')).toHaveFocus();
});

test('the summary has the focus once a file is checked, but takes it from nothing else', async () => {
  // Shorter than what the page then holds.
  await page.viewport(430, 500);
  const { instead } = serve();
  await open();
  await choose(whole);
  const heading = page.getByRole('heading', { name: 'What is in the file' });
  await expect.element(heading).toHaveFocus();
  expect(heading.element().getBoundingClientRect().top).toBeLessThan(200);

  let give = (_: undefined) => {};
  const slow = new Promise<undefined>((resolve) => {
    give = resolve;
  });
  instead['POST /api/import/part'] = [() => slow.then(() => new Response(null, { status: 204 }))];
  await choose(whole);
  await expect.element(page.getByText('Checking the file.', { exact: false })).toBeVisible();
  const elsewhere = page.getByRole('navigation').getByRole('link', { name: 'Settings' });
  (elsewhere.element() as HTMLElement).focus();
  give(undefined);
  await expect.element(checked()).toBeVisible();
  await expect.element(elsewhere).toHaveFocus();
});

const sizes = [
  [320, 640, '100%'],
  [430, 932, '100%'],
  [430, 932, '200%'],
  [320, 640, '200%'],
  [932, 430, '100%'],
  [932, 430, '200%'],
] as const;

/** Whether nothing of a button is under the bar of tabs, or outside the window. */
function isClear(name: string): boolean {
  const box = button(name).element().getBoundingClientRect();
  const beside = page.getByRole('navigation').element().getBoundingClientRect();
  const isBeside = beside.height > window.innerHeight / 2;
  return box.top >= 0 && box.bottom <= (isBeside ? window.innerHeight : beside.top);
}

test.for(sizes)(
  'the button stays in sight at %i by %i with text at %s',
  async ([width, height, text]) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = text;
    const { summary } = serve();
    summary.isOverDailyWrites = true;
    let refusePasskey = (_: unknown) => {};
    usePasskey().mockReturnValue(
      new Promise((_, reject) => {
        refusePasskey = reject;
      }),
    );
    await open();
    await choose(whole);
    await expect.element(checked()).toBeInTheDocument();
    await document.fonts.ready;
    const importing = button('Import library');

    await importing.click();
    await expect.element(page.getByText('Follow the prompt from your device.')).toBeInTheDocument();
    await expect.element(importing).toHaveFocus();
    await expect.poll(() => isClear('Import library')).toBe(true);

    refusePasskey(new DOMException('No', 'NotAllowedError'));
    await expect.element(alert('No passkey was used')).toBeInTheDocument();
    await expect.element(importing).toHaveFocus();
    await expect.poll(() => isClear('Import library')).toBe(true);
  },
);

test.for(sizes)(
  'Cancel stays in sight when the connection is lost at %i by %i with text at %s',
  async ([width, height, text]) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = text;
    const { instead } = serve();
    let lose = () => {};
    instead['POST /api/import/part'] = [
      () =>
        new Promise((_, reject) => {
          lose = () => reject(new TypeError('Failed to fetch'));
        }),
    ];
    await open();
    await document.fonts.ready;
    await choose(whole);
    await expect.element(page.getByText('0% read')).toBeInTheDocument();
    const cancel = button('Cancel').element() as HTMLElement;
    cancel.focus();
    // Just above the bar, where one more line pushes it under.
    cancel.scrollIntoView({ block: 'nearest' });
    expect(isClear('Cancel')).toBe(true);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    lose();

    await expect.element(page.getByText('Connection lost. Trying again.')).toBeInTheDocument();
    await expect.element(button('Cancel')).toHaveFocus();
    await expect.poll(() => isClear('Cancel')).toBe(true);
  },
);

test('a library that got something meanwhile is left alone, and the file forgotten', async () => {
  const { instead, state } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [
    () => {
      state.isLibraryEmpty = false;
      return refuse(409, 'library_not_empty');
    },
  ];
  await open();
  await choose(whole);

  await button('Import library').click();

  await expect.element(alert('so nothing was imported')).toBeVisible();
  await expect.poll(() => state.waiting).toBeNull();
  expect(button('Import library').elements()).toEqual([]);
  expect(page.getByText('Done.', { exact: false }).elements()).toEqual([]);
});

test('Cancel forgets a file that was checked', async () => {
  const { state } = serve();
  await open();
  await choose(whole);

  await button('Cancel').click();

  await expect.element(button('Choose file')).toHaveFocus();
  await expect.element(page.getByText('Cancelled. Nothing was imported.')).toBeVisible();
  await expect.poll(() => state.waiting).toBeNull();
  expect(checked().elements()).toEqual([]);
  await expect.element(button('Choose file')).toBeVisible();
});

test('Cancel stops a file that is on its way, and only then has it forgotten', async () => {
  const { asked, instead } = serve();
  let give = (_: Response) => {};
  instead['POST /api/import/part'] = [
    () =>
      new Promise<Response>((resolve) => {
        give = resolve;
      }),
  ];
  await open();
  await choose(whole);
  await expect.poll(() => asked().at(-1)).toBe('POST /api/import/part');

  await button('Cancel').click();
  expect(asked()).not.toContain('DELETE /api/import');
  give(new Response(null, { status: 204 }));

  await expect.poll(asked).toContain('DELETE /api/import');
  expect(asked().filter((route) => route.endsWith('/part'))).toHaveLength(1);
  await expect.element(button('Choose file')).not.toHaveAttribute('aria-disabled');
  expect(alert().elements()).toEqual([]);
});

test('leaving the page forgets the file', async () => {
  const { asked } = serve();
  const { unmount } = await open();
  await choose(whole);
  await expect.element(checked()).toBeVisible();

  await unmount();

  expect(asked().at(-1)).toBe('DELETE /api/import');
});

/** Until this is let go, nothing more is answered on the route. */
function holdBack(instead: ReturnType<typeof serve>['instead'], route: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  instead[route] = [() => held.then(() => new Response(null, { status: 204 }))];
  return () => release();
}

test('leaving while the file is checked sends no more of it, and then has it forgotten', async () => {
  const { asked, instead, sent } = serve();
  const release = holdBack(instead, 'POST /api/import/part');
  const { unmount } = await open();
  await choose(whole);
  await expect.poll(() => asked().at(-1)).toBe('POST /api/import/part');

  await unmount();
  expect(asked()).not.toContain('DELETE /api/import');
  release();

  await expect.poll(() => asked().at(-1)).toBe('DELETE /api/import');
  expect(sent.at(-1)?.body).toEqual({ id: 'an-import' });
  expect(asked().filter((route) => route.endsWith('/part'))).toHaveLength(1);
});

test('leaving while it is imported does not take the file away', async () => {
  const { asked, instead } = serve();
  usePasskey();
  const release = holdBack(instead, 'POST /api/import/finish');
  const { unmount } = await open();
  await choose(whole);
  await button('Import library').click();
  await expect.poll(() => asked().at(-1)).toBe('POST /api/import/finish');

  await unmount();
  release();
  await new Promise(requestAnimationFrame);

  expect(asked()).not.toContain('DELETE /api/import');
});

test('leaving while the passkey is asked for has the file forgotten once it is refused', async () => {
  const { asked } = serve();
  let refusePasskey = (_: unknown) => {};
  const passkey = usePasskey().mockReturnValue(
    new Promise((_, reject) => {
      refusePasskey = reject;
    }),
  );
  const { unmount } = await open();
  await choose(whole);
  await button('Import library').click();
  await expect.poll(() => passkey.mock.calls.length).toBe(1);

  await unmount();
  refusePasskey(new DOMException('No', 'NotAllowedError'));

  await expect.poll(() => asked().at(-1)).toBe('DELETE /api/import');
});

test('a file that is chosen offline is said at once to need a connection', async () => {
  const { asked } = serve();
  await open();
  await expect.element(page.getByRole('button', { name: /^Choose/ })).toBeVisible();
  const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  await choose(whole);

  await expect.element(alert(m.failure_offline())).toBeVisible();
  expect(asked().filter((route) => route !== 'GET /api/import')).toEqual([]);
  offline.mockRestore();
});

test('a file that was left behind is named, and can be deleted', async () => {
  const { state } = serve({ waiting: 'left-behind' });
  await open();
  const name = 'An import was not finished';
  await expect.element(page.getByRole('heading', { name })).toBeVisible();

  await button('Delete the server’s copy').click();

  await expect.poll(() => page.getByRole('heading', { name }).elements()).toEqual([]);
  expect(state.waiting).toBeNull();
  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
});

test('the button opens the choice of a file', async () => {
  serve();
  await open();
  const opened = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});

  await button('Choose file').click();

  expect(opened).toHaveBeenCalledOnce();
});

test.for(['light', 'dark'])('a checked file is accessible in the %s theme', async (theme) => {
  document.documentElement.setAttribute('data-theme', theme);
  const { summary } = serve();
  Object.assign(summary, { timeZone: 'America/Argentina/ComodRivadavia', isOverDailyWrites: true });
  await open();
  await choose(whole);
  await expect.element(checked()).toBeVisible();

  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';

  expect((await axe.run(document.body)).violations.map(({ id }) => id)).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});
