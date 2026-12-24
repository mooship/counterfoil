import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { SetupPage } from './setup-page.tsx';
import { SignInPage } from './sign-in-page.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const offline = 'The server could not be reached. Check your connection, then try again.';
const refused = 'That passkey was not accepted. Please try again.';

function answerWith(answer: (path: string) => Response | Promise<Response>) {
  const fetched = vi.fn(async (path: string, _init?: RequestInit) => answer(path));
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

const refusal = (code: string, message: string) =>
  Response.json({ error: { code, message } }, { status: 403 });
const refuse = (code: string, message: string) => answerWith(() => refusal(code, message));

/** Requests that wait until the test lets them go on. */
function holdRequests() {
  const waiting: ((response: Response) => void)[] = [];
  const fetched = answerWith(() => new Promise((resolve) => waiting.push(resolve)));
  return { fetched, release: (response: Response) => waiting.shift()?.(response) };
}

const options = {
  challenge: 'AAAA',
  rp: { name: 'Stubs' },
  user: { id: 'AAAA', name: 'Stubs', displayName: '' },
  pubKeyCredParams: [],
};
const allow = () =>
  answerWith((path) =>
    path.endsWith('/options') ? Response.json({ options }) : new Response(null, { status: 204 }),
  );

const showSignIn = (isSignedIn = false) =>
  render(<SignInPage wasSignedIn={Promise.resolve(isSignedIn)} />);

async function fillInSetup({ token = 'an-invented-token', name = 'My phone' } = {}) {
  const screen = await render(<SetupPage />);
  await screen.getByLabelText('Setup token').fill(token);
  await screen.getByLabelText('Name for this passkey').fill(name);
  return screen;
}

test('signing out keeps focus on the button, which then signs in', async () => {
  const fetched = answerWith(() => new Response(null, { status: 204 }));
  const screen = await showSignIn(true);
  await expect.element(screen.getByRole('status')).toHaveTextContent('You are signed in.');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toHaveFocus();
  await expect
    .element(screen.getByRole('status'))
    .toHaveTextContent('Sign in with your passkey to open your library.');
  expect(fetched).toHaveBeenCalledWith('/api/sign-out', { method: 'POST' });
});

test('signing out works even if the session has already ended', async () => {
  refuse('not_signed_in', 'Sign in to continue.');
  const screen = await showSignIn(true);

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect.element(screen.getByRole('alert')).toBeEmptyDOMElement();
});

test('a refusal is announced in the words of the server, and again if it comes again', async () => {
  const { release } = holdRequests();
  const screen = await showSignIn();
  const button = screen.getByRole('button', { name: 'Sign in' });
  const alert = screen.getByRole('alert');

  await button.click();
  release(refusal('passkey_refused', refused));
  await expect.element(alert).toHaveTextContent(refused);

  // The same words are heard again only if they were gone in between.
  await button.click();
  await expect.element(alert).toBeEmptyDOMElement();
  release(refusal('passkey_refused', refused));
  await expect.element(alert).toHaveTextContent(refused);
});

test('each kind of failure has its own words', async () => {
  const screen = await showSignIn();
  const button = screen.getByRole('button', { name: 'Sign in' });
  const failWith = async (words: string) => {
    await button.click();
    await expect.element(screen.getByRole('alert')).toHaveTextContent(words);
  };

  answerWith(() => Promise.reject(new TypeError('Failed to fetch')));
  await failWith(offline);

  answerWith(() => new Response('<h1>Bad gateway</h1>', { status: 502 }));
  await failWith('The server is not answering as it should. Try again in a few minutes.');

  allow();
  const get = vi.spyOn(navigator.credentials, 'get');
  get.mockRejectedValueOnce(new DOMException('private details', 'NotAllowedError'));
  await failWith('No passkey was used. Try again when you are ready.');

  get.mockResolvedValueOnce(null);
  await failWith('Something went wrong. Please try again.');

  const fetched = allow();
  vi.stubGlobal('PublicKeyCredential', undefined);
  await failWith(
    'This browser cannot use passkeys. Update it, or open this page in another browser.',
  );
  expect(fetched).not.toHaveBeenCalled();
});

test('while waiting, the page says to follow the device', async () => {
  holdRequests();
  const signIn = await showSignIn();
  await signIn.getByRole('button', { name: 'Sign in' }).click();
  await expect
    .element(signIn.getByRole('status'))
    .toHaveTextContent('Follow the prompt from your device.');
  await signIn.unmount();

  const setup = await fillInSetup();
  await expect.element(setup.getByRole('status')).toBeEmptyDOMElement();
  await setup.getByRole('button', { name: 'Add passkey' }).click();
  await expect
    .element(setup.getByRole('status'))
    .toHaveTextContent('Follow the prompt from your device.');
});

test('a refused setup keeps what was typed, and sends the token in the body alone', async () => {
  const fetched = refuse('setup_refused', 'Setup is closed, or the token is not right.');
  const screen = await fillInSetup({ token: ' an-invented-token ' });
  const token = screen.getByLabelText('Setup token');
  expect(screen.getByRole('link').elements()).toEqual([]);

  await screen.getByRole('button', { name: 'Add passkey' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('Setup is closed, or the token is not right.');
  await expect.element(token).toHaveValue(' an-invented-token ');
  // Pasted text often brings spaces with it.
  expect(fetched).toHaveBeenCalledWith('/api/auth/setup/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'an-invented-token', name: 'My phone' }),
  });
  await expect.element(token).toHaveAttribute('type', 'password');
  expect(document.querySelector('form')?.method).toBe('post');
  await expect
    .element(screen.getByRole('link', { name: 'Go to sign in' }))
    .toHaveAttribute('href', '/');
  await expect
    .element(screen.getByRole('link', { name: 'How to recover access' }))
    .toHaveAttribute('href', expect.stringMatching(/\/docs\/recovering-access\.md$/));
});

test.for([
  ['   ', 'Give the passkey a name.'],
  ['x'.repeat(61), 'Use 60 characters or fewer.'],
] as const)('the name %j is refused before anything is asked', async ([name, words]) => {
  const fetched = allow();
  const create = vi.spyOn(navigator.credentials, 'create');
  const screen = await fillInSetup({ name });

  await screen.getByRole('button', { name: 'Add passkey' }).click();

  const field = screen.getByLabelText('Name for this passkey');
  await expect.element(field).toBeInvalid();
  await expect.element(field).toHaveAccessibleDescription(expect.stringContaining(words));
  await expect.element(field).toHaveFocus();
  expect(fetched).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

test('a second press of Enter while waiting asks for nothing more', async () => {
  const { fetched } = holdRequests();
  const screen = await fillInSetup();
  await screen.getByLabelText('Setup token').click();

  await userEvent.keyboard('{Enter}');
  await expect.element(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
  await userEvent.keyboard('{Enter}');

  expect(fetched).toHaveBeenCalledTimes(1);
});

test('once the passkey is added, focus moves to the news', async () => {
  allow();
  const bytes = new Uint8Array([1]).buffer;
  vi.spyOn(navigator.credentials, 'create').mockResolvedValue({
    id: 'AQ',
    rawId: bytes,
    type: 'public-key',
    response: { clientDataJSON: bytes, attestationObject: bytes },
    getClientExtensionResults: () => ({}),
  } as unknown as Credential);
  const screen = await fillInSetup();

  await screen.getByRole('button', { name: 'Add passkey' }).click();

  await expect
    .element(screen.getByRole('heading', { name: 'Your passkey is ready' }))
    .toHaveFocus();
});

test('a device that already has a passkey is sent to sign in with it', async () => {
  allow();
  vi.spyOn(navigator.credentials, 'create').mockRejectedValue(
    new DOMException('private details', 'InvalidStateError'),
  );
  const screen = await fillInSetup();

  await screen.getByRole('button', { name: 'Add passkey' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('This device already has a passkey for this site. Sign in with it instead.');
});

test('a slow start says what it waits for, and a quick one does not flash', async () => {
  const screen = await render(<App path="/" wasSignedIn={new Promise(() => {})} />);

  const waiting = screen.getByText('Checking whether you are signed in.');
  await expect.element(waiting).toBeInTheDocument();
  const { animationDelay, animationFillMode } = getComputedStyle(waiting.element());
  expect(Number.parseFloat(animationDelay)).toBeGreaterThanOrEqual(0.3);
  // Unseen until the delay is over.
  expect(animationFillMode).toBe('backwards');
});

test('both fields are as wide as the form, and the button is not', async () => {
  const screen = await render(<SetupPage />);
  const width = (locator: { element(): Element }) =>
    locator.element().getBoundingClientRect().width;
  const form = document.querySelector('form')?.getBoundingClientRect().width;

  expect(width(screen.getByLabelText('Setup token'))).toBe(form);
  expect(width(screen.getByLabelText('Name for this passkey'))).toBe(form);
  expect(width(screen.getByRole('button'))).toBeLessThan(form ?? 0);
});

test.for(['light', 'dark'] as const)(
  'every state is accessible and fits a small phone in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    document.documentElement.dataset['theme'] = theme;
    const problems = async () => {
      const { violations } = await axe.run(document.body);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
      return violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
    };
    refuse('setup_refused', 'Setup is closed, or the token is not right.');

    const setup = await fillInSetup({ name: ' ' });
    await setup.getByRole('button').click();
    await expect.element(setup.getByLabelText('Name for this passkey')).toBeInvalid();
    expect(await problems()).toEqual([]);
    await setup.getByLabelText('Name for this passkey').fill('My phone');
    await setup.getByRole('button').click();
    await expect.element(setup.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
    expect(await problems()).toEqual([]);
    await setup.unmount();

    const signIn = await showSignIn();
    await signIn.getByRole('button').click();
    await expect.element(signIn.getByRole('alert')).not.toBeEmptyDOMElement();
    expect(await problems()).toEqual([]);
    delete document.documentElement.dataset['theme'];
  },
);
