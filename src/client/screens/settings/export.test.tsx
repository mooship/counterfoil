import axe from 'axe-core';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../design/global.css.ts';
import { ExportScreen } from './export.tsx';

const fileName = 'counterfoil-library-2026-12-24.json';
const bytes = new Uint8Array([1]).buffer;
const proof = {
  id: 'AQ',
  rawId: bytes,
  type: 'public-key',
  response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
  getClientExtensionResults: () => ({}),
} as unknown as Credential;

type Refusal = { status: number; code?: string };
type Part = { text: string; next?: object } | Refusal | 'unreachable' | 'cut off' | 'slow';

const changed: Refusal = { status: 409, code: 'library_changed' };

/** A server that gives these parts one after another, and what was asked of it. */
function serve(parts: Part[]) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    sent.push({ path, body: JSON.parse(String(init.body)) });
    if (path === '/api/export/options') return Response.json({ options: { challenge: 'AAAA' } });
    if (path === '/api/export') return Response.json({ ticket: 'a-ticket', fileName });
    const part = parts.shift();
    if (!part || part === 'unreachable') throw new TypeError('Failed to fetch');
    if (part === 'slow') return new Promise<Response>(() => {});
    if (part === 'cut off') {
      const body = new ReadableStream({ pull: (stream) => stream.error(new TypeError('Lost')) });
      return new Response(body);
    }
    if ('status' in part) {
      const { status, code } = part;
      if (!code) return new Response('<h1>Bad gateway</h1>', { status });
      return Response.json({ error: { code, message: 'No.' } }, { status });
    }
    return new Response(part.text, {
      headers: { ...(part.next && { 'Next-Part': JSON.stringify(part.next) }) },
    });
  });
  return sent;
}

const usePasskey = () => vi.spyOn(navigator.credentials, 'get').mockResolvedValue(proof);

/** The files that the page has the browser download. */
function watchDownloads() {
  const files: { name: string; file: Promise<Blob> }[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    files.push({ name: '', file: Promise.resolve(file as Blob) });
    return 'blob:invented';
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const last = files.at(-1);
    if (last && this.href === 'blob:invented') last.name = this.download;
  });
  return files;
}

function openFromHomeScreen(share: (data: ShareData) => Promise<void>, canShare = true) {
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: () => canShare, configurable: true });
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
}

beforeEach(async () => {
  await page.viewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of ['standalone', 'canShare', 'share']) Reflect.deleteProperty(navigator, name);
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
});

const press = (name: string) => page.getByRole('button', { name }).click();

test('a passkey opens the file, which comes in parts and is saved whole', async () => {
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  const sent = serve([{ text: '\uFEFF{"titles":[', next }, { text: ']}' }]);
  const asked = usePasskey();
  const files = watchDownloads();
  await render(<ExportScreen />);

  await press('Export everything');
  await expect.element(page.getByText(ready(fileName, '1 kB'))).toBeVisible();
  expect(files).toEqual([]);
  await press('Save library file');

  expect(asked).toHaveBeenCalledOnce();
  expect(sent.map(({ path }) => path)).toEqual([
    '/api/export/options',
    '/api/export',
    '/api/export/part',
    '/api/export/part',
  ]);
  expect(sent[1]?.body).toEqual({ kind: 'library', proof: expect.any(Object) });
  expect(sent[2]?.body).toEqual({ kind: 'library', ticket: 'a-ticket' });
  expect(sent[3]?.body).toEqual({ kind: 'library', ticket: 'a-ticket', from: next });
  expect(files.map(({ name }) => name)).toEqual([fileName]);
  const file = await files[0]?.file;
  expect(file?.type).toBe('application/json');
  // Its first three bytes too, which reading it as text would drop.
  expect(new Uint8Array((await file?.arrayBuffer()) ?? new ArrayBuffer()).slice(0, 4)).toEqual(
    new Uint8Array([0xef, 0xbb, 0xbf, 0x7b]),
  );
  expect(await file?.text()).toMatch(/\{"titles":\[\]\}$/);
});

test('viewings are asked for by their own name', async () => {
  const sent = serve([{ text: '"Title"' }]);
  usePasskey();
  await render(<ExportScreen />);

  await press('Export viewings');
  await expect.element(page.getByRole('button', { name: 'Save viewings file' })).toBeVisible();

  expect(sent.map(({ body }) => body['kind'])).toEqual(['viewings', 'viewings', 'viewings']);
});

test('a library that changes meanwhile is read again from the start, without another check', async () => {
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  const sent = serve([{ text: 'torn', next }, changed, { text: 'whole' }]);
  const asked = usePasskey();
  const files = watchDownloads();
  await render(<ExportScreen />);

  await press('Export everything');
  await press('Save library file');

  expect(asked).toHaveBeenCalledOnce();
  expect(sent.at(-1)?.body).not.toHaveProperty('from');
  expect(await (await files[0]?.file)?.text()).toBe('whole');
});

test('a library that never stops changing gives no file, and says so', async () => {
  const sent = serve([changed, changed, changed, { text: 'late' }]);
  usePasskey();
  await render(<ExportScreen />);

  await press('Export everything');

  await expect
    .element(page.getByText('The library kept changing while it was copied.', { exact: false }))
    .toBeVisible();
  expect(partsAsked(sent)).toBe(3);
  expect(page.getByRole('button', { name: 'Save library file' }).elements()).toEqual([]);
});

const partsAsked = (sent: { path: string }[]) =>
  sent.filter(({ path }) => path === '/api/export/part').length;

/**
 * Ends the wait that follows each of these requests for a part, and checks that nothing is
 * asked for before that. Not with `expect.poll`, which moves a faked clock on at each try.
 */
async function endWaits(sent: { path: string }[], requests: number[]) {
  const frame = () => new Promise(requestAnimationFrame);
  for (const count of requests) {
    while (partsAsked(sent) < count || vi.getTimerCount() === 0) await frame();
    expect(partsAsked(sent)).toBe(count);
    vi.advanceTimersToNextTimer();
  }
}

/** What a screen reader is told, each time that it is told something. */
function listen() {
  const said: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      const region = (target instanceof Element ? target : target.parentElement)?.closest(
        '[role=status]',
      );
      const text = region?.textContent;
      if (text && said.at(-1) !== text) said.push(text);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return said;
}

const making =
  'Making the file. A large library can take a minute. ' +
  'Stay on this page until you have saved the file.';
const ready = (name: string, size: string) =>
  `Ready: ${name}, ${size}. Stay on this page until you have saved the file.`;

test('how much has been read is shown, and not read out at each part', async () => {
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  serve([{ text: 'x'.repeat(700_000), next }, { text: 'x'.repeat(500_000), next }, 'slow']);
  usePasskey();
  await render(<ExportScreen />);
  const said = listen();

  await press('Export everything');

  const amount = page.getByText('1.2 MB so far');
  await expect.element(amount).toBeVisible();
  expect(amount.element().closest('[role=status], [role=alert], [aria-live]')).toBeNull();
  expect(said).toEqual(['Follow the prompt from your device.', making]);
});

test('a lost connection is said once while a part is asked for again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  const sent = serve([{ text: 'one', next }, 'unreachable', 'unreachable', { text: 'two' }]);
  usePasskey();
  await render(<ExportScreen />);
  const said = listen();

  await press('Export everything');
  await endWaits(sent, [2, 3]);
  await expect.element(page.getByRole('button', { name: 'Save library file' })).toBeVisible();

  expect(said.filter((text) => text === 'Connection lost. Trying again.')).toHaveLength(1);
  expect(page.getByText('Connection lost', { exact: false }).elements()).toEqual([]);
  expect(page.getByText('so far', { exact: false }).elements()).toEqual([]);
});

test('starting again because the library changed is said, and the amount starts again too', async () => {
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  serve([{ text: 'x'.repeat(700_000), next }, changed, { text: 'x', next }, 'slow']);
  usePasskey();
  await render(<ExportScreen />);

  await press('Export everything');

  await expect
    .element(page.getByRole('status').filter({ hasText: 'The library changed' }))
    .toHaveTextContent('The library changed, so the copy is starting again.');
  await expect.element(page.getByText('1 kB so far')).toBeVisible();
});

test('a file that is ready is kept until a new check has passed', async () => {
  serve([{ text: 'old' }, 'slow']);
  const asked = usePasskey();
  await render(<ExportScreen />);
  await press('Export everything');
  const save = page.getByRole('button', { name: 'Save library file' });
  await expect.element(save).toBeVisible();

  asked.mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
  await press('Export everything');
  await expect.element(page.getByText('No passkey was used', { exact: false })).toBeVisible();
  await expect.element(save).toBeVisible();
  await expect.element(page.getByText(ready(fileName, '1 kB'))).toBeVisible();

  await press('Export everything');
  await expect.element(page.getByText(making)).toBeVisible();
  expect(save.elements()).toEqual([]);
});

test('one file can be saved while the other is still being made', async () => {
  serve(['slow', { text: '"Title"' }]);
  usePasskey();
  const files = watchDownloads();
  await render(<ExportScreen />);
  await press('Export everything');
  await expect.element(page.getByText(making)).toBeVisible();

  await press('Export viewings');
  await press('Save viewings file');

  await expect
    .element(page.getByRole('button', { name: 'Export viewings' }))
    .not.toHaveAttribute('aria-disabled');
  await expect
    .element(page.getByRole('button', { name: 'Export everything' }))
    .toHaveAttribute('aria-disabled');
  expect(files).toHaveLength(1);
});

test('a part that fails on the way is asked for again, and the others are kept', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const next = { mark: 'a mark', section: 1, after: 'a row' };
  const failing: Part[] = ['unreachable', { status: 503 }, 'cut off'];
  const sent = serve([
    { text: 'one ', next },
    ...failing,
    { text: 'two ', next },
    { status: 500, code: 'unexpected' },
    { text: 'three' },
  ]);
  const asked = usePasskey();
  const files = watchDownloads();
  await render(<ExportScreen />);

  await press('Export everything');
  await endWaits(sent, [2, 3, 4, 6]);
  await press('Save library file');

  expect(asked).toHaveBeenCalledOnce();
  expect(sent.slice(3).map(({ body }) => body['from'])).toEqual(Array(6).fill(next));
  expect(await (await files[0]?.file)?.text()).toBe('one two three');
});

test('a part that keeps failing ends the export, and says why', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const sent = serve([]);
  usePasskey();
  await render(<ExportScreen />);

  await press('Export everything');
  await endWaits(sent, [1, 2, 3]);

  await expect.element(page.getByText('could not be reached', { exact: false })).toBeVisible();
  expect(partsAsked(sent)).toBe(4);
});

test.for([
  [{ status: 403, code: 'export_expired' }, 'The export took too long. Start it again.'],
  [{ status: 429 }, ''],
  [{ status: 400, code: 'invalid_input' }, ''],
] as const)('%j is not asked for again', async ([refusal, message]) => {
  const sent = serve([refusal, { text: 'late' }]);
  usePasskey();
  await render(<ExportScreen />);

  await press('Export everything');

  const alerts = page.getByRole('alert').filter({ hasText: message || /./ });
  await expect.element(alerts).toBeVisible();
  expect(partsAsked(sent)).toBe(1);
  expect(page.getByRole('button', { name: 'Save library file' }).elements()).toEqual([]);
});

test('without the passkey nothing is asked for, and it can be tried again', async () => {
  const sent = serve([{ text: '{}' }]);
  const asked = vi
    .spyOn(navigator.credentials, 'get')
    .mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
  await render(<ExportScreen />);

  await press('Export everything');
  await expect.element(page.getByText('No passkey was used', { exact: false })).toBeVisible();
  expect(sent.map(({ path }) => path)).toEqual(['/api/export/options']);

  asked.mockResolvedValue(proof);
  await press('Export everything');
  await expect.element(page.getByRole('button', { name: 'Save library file' })).toBeVisible();
  expect(page.getByText('No passkey was used', { exact: false }).elements()).toEqual([]);
});

test('the parts stop when the page is left', async () => {
  let give = (_: Response) => {};
  const sent = serve([]);
  const server = fetch;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path !== '/api/export/part') return server(path, init);
    sent.push({ path, body: {} });
    return new Promise<Response>((resolve) => {
      give = resolve;
    });
  });
  usePasskey();
  const screen = await render(<ExportScreen />);
  await press('Export everything');
  await expect.element(page.getByText('Making the file.', { exact: false })).toBeVisible();
  await expect.poll(() => sent.at(-1)?.path).toBe('/api/export/part');
  const before = sent.length;

  await screen.unmount();
  give(new Response('{', { headers: { 'Next-Part': '{}' } }));
  await new Promise((done) => requestAnimationFrame(done));

  expect(sent).toHaveLength(before);
});

test('an app on the Home Screen of an iPhone gives the file to the share sheet', async () => {
  serve([{ text: '{}' }]);
  usePasskey();
  const files = watchDownloads();
  const share = vi.fn(async (_: ShareData) => {});
  openFromHomeScreen(share);
  await render(<ExportScreen />);

  await press('Export everything');
  await press('Save library file');

  expect(share).toHaveBeenCalledOnce();
  const [shared] = share.mock.calls[0]?.[0].files ?? [];
  expect(shared?.name).toBe(fileName);
  expect(await shared?.text()).toBe('{}');
  expect(files).toEqual([]);
});

test('closing the share sheet is no failure, and any other end is said', async () => {
  serve([{ text: '{}' }]);
  usePasskey();
  const share = vi.fn().mockRejectedValueOnce(new DOMException('Closed', 'AbortError'));
  openFromHomeScreen(share);
  await render(<ExportScreen />);
  await press('Export everything');
  await press('Save library file');
  await expect
    .element(page.getByRole('button', { name: 'Save library file' }))
    .not.toHaveAttribute('aria-disabled');
  const alerts = () =>
    page
      .getByRole('alert')
      .elements()
      .map(({ textContent }) => textContent)
      .join('');
  expect(alerts()).toBe('');

  share.mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
  await press('Save library file');

  await expect.poll(alerts).toBe('The file could not be saved. Press “Save library file” again.');
});

test('a file that cannot be shared is downloaded there too', async () => {
  serve([{ text: '{}' }]);
  usePasskey();
  const files = watchDownloads();
  const share = vi.fn();
  openFromHomeScreen(share, false);
  await render(<ExportScreen />);

  await press('Export everything');
  await press('Save library file');

  expect(share).not.toHaveBeenCalled();
  expect(files.map(({ name }) => name)).toEqual([fileName]);
});

test.for(['light', 'dark'])('a file that is ready is accessible in the %s theme', async (theme) => {
  document.documentElement.setAttribute('data-theme', theme);
  serve([{ text: 'x'.repeat(1_234_567) }]);
  usePasskey();
  await render(
    <main>
      <h1>Export</h1>
      <ExportScreen />
    </main>,
  );
  await press('Export everything');
  await expect.element(page.getByText('1.2 MB', { exact: false })).toBeVisible();

  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';

  expect((await axe.run(document.body)).violations.map(({ id }) => id)).toEqual([]);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});
