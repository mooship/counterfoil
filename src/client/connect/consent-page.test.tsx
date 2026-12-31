import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { type ConsentView, readConsent } from './consent.ts';
import { ConsentPage } from './consent-page.tsx';

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset['theme'];
});

const asking = {
  kind: 'ask',
  instanceName: 'Stubs',
  clientName: 'Example assistant',
  publishedBy: null,
  redirectHost: 'claude.ai',
  isLocal: false,
  wantsToWrite: true,
  token: 'page-token',
} satisfies ConsentView;
const signedOut = { kind: 'signed_out', instanceName: 'Stubs' } as const;

const show = (consent: ConsentView, reload = () => {}) =>
  render(<ConsentPage consent={consent} query="client_id=x" reload={reload} />);

/** The fields that a form would have sent, in place of leaving the page. */
function catchForm() {
  const sent: { action: string; method: string; fields: object }[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (
    this: HTMLFormElement,
  ) {
    const { pathname } = new URL(this.action);
    sent.push({
      action: pathname,
      method: this.method,
      fields: Object.fromEntries(new FormData(this)),
    });
  });
  return sent;
}

function usePasskey() {
  const bytes = new Uint8Array([1]).buffer;
  vi.spyOn(navigator.credentials, 'get').mockResolvedValue({
    id: 'AQ',
    rawId: bytes,
    type: 'public-key',
    response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
    getClientExtensionResults: () => ({}),
  } as unknown as Credential);
  const fetched = vi.fn(async (_path: string, _init?: RequestInit) =>
    Response.json({ options: { challenge: 'AAAA' } }),
  );
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

test('says who asks and where the key goes, and that a name proves nothing', async () => {
  const screen = await show(asking);

  await expect
    .element(screen.getByRole('heading', { name: 'Connect an app to Stubs' }))
    .toBeVisible();
  await expect.element(screen.getByText('Example assistant')).toBeVisible();
  await expect.element(screen.getByText('claude.ai')).toBeVisible();
  await expect.element(screen.getByText(/An app chooses its own name/)).toBeVisible();
  await expect.element(screen.getByText(/link that someone sent you/)).toBeVisible();
  await expect
    .element(screen.getByText(/not been used for about 30 days, and for a year at most/))
    .toBeVisible();
  await expect.element(screen.getByText(/this device/)).not.toBeInTheDocument();
});

test('says which site vouches for the app, and when the app is on this device', async () => {
  const screen = await show({
    ...asking,
    publishedBy: 'app.example',
    redirectHost: 'localhost:3118',
    isLocal: true,
  });

  await expect.element(screen.getByText('app.example')).toBeVisible();
  // The address means little to most people, so it comes second.
  await expect.element(screen.getByText(/^A program on this device/)).toBeVisible();
  await expect.element(screen.getByText('localhost:3118')).toBeVisible();
});

test('connecting takes the passkey for the access chosen, and sends both', async () => {
  const fetched = usePasskey();
  const sent = catchForm();
  const screen = await show(asking);
  await screen.getByText('Read only').click();

  await screen.getByRole('button', { name: 'Connect with passkey' }).click();

  await expect.poll(() => sent).toHaveLength(1);
  expect(fetched).toHaveBeenCalledWith('/api/connected-apps/connection-options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'client_id=x', access: 'read' }),
    signal: expect.any(AbortSignal),
  });
  expect(sent[0]).toEqual({
    action: '/authorize',
    method: 'post',
    fields: {
      query: 'client_id=x',
      token: 'page-token',
      decision: 'connect',
      access: 'read',
      proof: expect.stringContaining('"id":"AQ"'),
    },
  });
  // The browser is on its way to the app, so nothing here is to be pressed again.
  await expect
    .element(screen.getByRole('button', { name: 'Connect with passkey' }))
    .toHaveAttribute('aria-busy', 'true');
});

test('an app that only reads is not offered more', async () => {
  usePasskey();
  const sent = catchForm();
  const screen = await show({ ...asking, wantsToWrite: false });
  expect(screen.getByRole('radio').elements()).toEqual([]);
  await expect.element(screen.getByText(/It cannot change anything/)).toBeVisible();

  await screen.getByRole('button', { name: 'Connect with passkey' }).click();

  await expect.poll(() => sent[0]?.fields).toMatchObject({ access: 'read' });
});

test('nothing is chosen beforehand, and connecting without a choice asks for one', async () => {
  const fetched = usePasskey();
  const screen = await show(asking);
  for (const name of ['Read and change', 'Read only']) {
    const radio = screen.getByRole('radio', { name });
    await expect.element(radio).not.toBeChecked();
    await expect.element(radio).toHaveAccessibleDescription(/every title, rating, date and note/);
  }

  await screen.getByRole('button', { name: 'Connect with passkey' }).click();

  const group = screen.getByRole('radiogroup', { name: 'What it may do' });
  await expect.element(group).toHaveAccessibleDescription('Choose what the app may do.');
  await expect.element(screen.getByRole('radio', { name: 'Read and change' })).toHaveFocus();
  expect(fetched).not.toHaveBeenCalled();

  await screen.getByText('Read only').click();
  await expect.element(screen.getByText('Choose what the app may do.')).not.toBeInTheDocument();
});

test('turning the app down takes no passkey', async () => {
  const fetched = usePasskey();
  const sent = catchForm();
  const screen = await show(asking);

  await screen.getByRole('button', { name: 'Do not connect' }).click();

  await expect
    .poll(() => sent[0]?.fields)
    .toEqual({
      query: 'client_id=x',
      token: 'page-token',
      decision: 'cancel',
    });
  expect(navigator.credentials.get).not.toHaveBeenCalled();
  expect(fetched.mock.calls.map(([path]) => path)).toEqual(['/health']);
});

test('offline, turning the app down stays here and says that nothing was connected', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const sent = catchForm();
  const screen = await show(asking);

  await screen.getByRole('button', { name: 'Do not connect' }).click();

  const alert = screen.getByRole('alert');
  await expect.element(alert).not.toBeEmptyDOMElement();
  expect(alert.element().textContent).toMatch(/^Nothing was connected\./);
  // Under the buttons it could be below the bottom of the screen.
  const button = screen.getByRole('button', { name: 'Do not connect' }).element();
  expect(alert.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    button.getBoundingClientRect().top,
  );
  expect(sent).toEqual([]);
});

test('a server that answers that it is unwell has still been reached', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'unavailable' }, { status: 503 }));
  const sent = catchForm();
  const screen = await show(asking);

  await screen.getByRole('button', { name: 'Do not connect' }).click();

  await expect.poll(() => sent).toHaveLength(1);
});

/** The page at /authorize as the Worker sends it. */
const pageWith = (consent: ConsentView) =>
  new DOMParser().parseFromString(
    `<script type="application/json" id="consent">${JSON.stringify(consent)}</script>`,
    'text/html',
  );

test('going back to a request that was answered does not ask again', async () => {
  usePasskey();
  const sent = catchForm();
  const asked = await show(asking);
  await asked.getByRole('button', { name: 'Do not connect' }).click();
  await expect.poll(() => sent).toHaveLength(1);
  await asked.unmount();

  const again = readConsent(pageWith(asking), 'client_id=x');
  expect(again).toEqual({ kind: 'answered' });
  const screen = await show({ kind: 'answered' });
  await expect
    .element(screen.getByRole('heading', { name: 'You have already answered this' }))
    .toBeVisible();
  expect(screen.getByRole('button').elements()).toEqual([]);

  expect(readConsent(pageWith(asking), 'client_id=another')).toEqual(asking);
});

test('an answer that was refused can be given again', async () => {
  usePasskey();
  const sent = catchForm();
  const screen = await show(asking);
  await screen.getByRole('button', { name: 'Do not connect' }).click();
  await expect.poll(() => sent).toHaveLength(1);

  readConsent(pageWith({ kind: 'problem', message: 'It took too long.', retry: '/x' }), '');

  expect(readConsent(pageWith(asking), 'client_id=x')).toEqual(asking);
});

test('without a passkey nothing is sent, and the page says why', async () => {
  usePasskey();
  vi.spyOn(navigator.credentials, 'get').mockRejectedValue(
    new DOMException('private details', 'NotAllowedError'),
  );
  const sent = catchForm();
  const screen = await show(asking);
  await screen.getByText('Read only').click();

  await screen.getByRole('button', { name: 'Connect with passkey' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('No passkey was used. Try again when you are ready.');
  expect(sent).toEqual([]);
});

test('signing in loads the same request again', async () => {
  usePasskey();
  const reload = vi.fn();
  const screen = await show(signedOut, reload);
  await expect.element(screen.getByText(/Stubs/).first()).toBeVisible();

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.poll(() => reload).toHaveBeenCalledTimes(1);
});

test('a problem is explained, with a way back to the request if there is one', async () => {
  const screen = await show({ kind: 'problem', message: 'It took too long.', retry: null });
  await expect.element(screen.getByText('It took too long.')).toBeVisible();
  expect(screen.getByRole('link').elements()).toEqual([]);
  await screen.unmount();

  const again = await show({
    kind: 'problem',
    message: 'It took too long.',
    retry: '/authorize?x',
  });
  await expect
    .element(again.getByRole('link', { name: 'Try again' }))
    .toHaveAttribute('href', '/authorize?x');
});

test('reads what the Worker wrote into the page, if it did', () => {
  expect(readConsent(document, '')).toBeUndefined();
  expect(readConsent(pageWith(asking), '')).toEqual(asking);
});

test.for(['light', 'dark'] as const)(
  'a hostile name stays in its place on a small phone in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    document.documentElement.dataset['theme'] = theme;
    const consents: ConsentView[] = [
      { ...asking, clientName: 'W'.repeat(60), redirectHost: `${'a'.repeat(63)}.example` },
      { ...asking, clientName: 'אפליקציה (claude.ai)', isLocal: true },
      { ...asking, wantsToWrite: false },
      { ...asking, instanceName: 'W'.repeat(60) },
      { kind: 'answered' },
      signedOut,
      { kind: 'problem', message: 'It took too long.', retry: '/authorize?x' },
    ];
    for (const consent of consents) {
      const screen = await show(consent);

      const { violations } = await axe.run(document.body);
      expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
      await screen.unmount();
    }
  },
);
