import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../../app.tsx';
import '../../design/global.css.ts';
import { createAppRouter } from '../../frame/routes.tsx';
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

/** A server with an empty library, which can be told to answer some requests otherwise. */
function serve(state = { isLibraryEmpty: true, isWaiting: false }) {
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
      state.isWaiting = true;
      summary.counts = counts as object;
      return Response.json({ id: 'an-import' });
    },
    'POST /api/import/part': () => new Response(null, { status: 204 }),
    'POST /api/import/check': () => Response.json(summary),
    'POST /api/import/options': () => Response.json({ options: { challenge: 'AAAA' } }),
    'POST /api/import/finish': () => {
      Object.assign(state, { isLibraryEmpty: false, isWaiting: false });
      return new Response(null, { status: 204 });
    },
    'DELETE /api/import': () => {
      state.isWaiting = false;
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
});

test('a library with something in it takes no file, and the page says why', async () => {
  serve({ isLibraryEmpty: false, isWaiting: false });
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
  expect(state.isWaiting).toBe(false);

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
      Object.assign(state, { isLibraryEmpty: false, isWaiting: false });
      return lost();
    },
  ];
  await open();
  await choose(whole);

  await button('Import library').click();

  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
});

test('an import that did not get through can be tried again', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/import/finish'] = [lost];
  await open();
  await choose(whole);

  await button('Import library').click();
  await expect.element(alert('could not be reached')).toBeVisible();

  await button('Import library').click();
  await expect.element(page.getByText('Done.', { exact: false })).toBeVisible();
});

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
  await expect.poll(() => state.isWaiting).toBe(false);
  expect(button('Import library').elements()).toEqual([]);
  expect(page.getByText('Done.', { exact: false }).elements()).toEqual([]);
});

test('Cancel forgets a file that was checked', async () => {
  const { state } = serve();
  await open();
  await choose(whole);

  await button('Cancel').click();

  await expect.element(page.getByRole('heading', { level: 1, name: 'Import' })).toHaveFocus();
  await expect.poll(() => state.isWaiting).toBe(false);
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

test('a file that was left behind is named, and can be deleted', async () => {
  const { state } = serve({ isLibraryEmpty: true, isWaiting: true });
  await open();
  const name = 'An import was not finished';
  await expect.element(page.getByRole('heading', { name })).toBeVisible();

  await button('Delete it now').click();

  await expect.poll(() => page.getByRole('heading', { name }).elements()).toEqual([]);
  expect(state.isWaiting).toBe(false);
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
