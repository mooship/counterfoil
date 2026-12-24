import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { explain } from './requests.ts';
import { SetupPage } from './setup-page.tsx';
import { SignInPage } from './sign-in-page.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

function answerWith(answer: () => Response | Promise<Response>) {
  const fetched = vi.fn((_path: string, _init?: RequestInit) => Promise.resolve(answer()));
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

const refuse = (message: string) => () => Response.json({ error: { message } }, { status: 403 });

test('signing out keeps focus on the button, which then signs in', async () => {
  const fetched = answerWith(() => new Response(null, { status: 204 }));
  const screen = await render(<SignInPage wasSignedIn={Promise.resolve(true)} />);
  await expect.element(screen.getByRole('status')).toHaveTextContent('You are signed in.');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  const button = screen.getByRole('button', { name: 'Sign in' });
  await expect.element(button).toHaveFocus();
  await expect
    .element(screen.getByRole('status'))
    .toHaveTextContent('Sign in with your passkey to open your library.');
  expect(fetched).toHaveBeenCalledWith('/api/sign-out', { method: 'POST' });
});

test('a refusal is announced in the words of the server', async () => {
  answerWith(refuse('There have been too many attempts.'));
  const screen = await render(<SignInPage wasSignedIn={Promise.resolve(false)} />);

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('There have been too many attempts.');
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});

test('being offline is explained', async () => {
  answerWith(() => Promise.reject(new TypeError('Failed to fetch')));
  const screen = await render(<SignInPage wasSignedIn={Promise.resolve(false)} />);

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('The server could not be reached. Check your connection, then try again.');
});

test('a refused setup keeps what was typed, and sends the token in the body alone', async () => {
  const fetched = answerWith(refuse('Setup is closed, or the token is not right.'));
  const screen = await render(<SetupPage />);
  const token = screen.getByLabelText('Setup token');
  await token.fill('an-invented-token');
  await screen.getByLabelText('Name for this passkey').fill('My phone');

  await screen.getByRole('button', { name: 'Add passkey' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('Setup is closed, or the token is not right.');
  await expect.element(token).toHaveValue('an-invented-token');
  expect(fetched).toHaveBeenCalledWith('/api/auth/setup/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'an-invented-token' }),
  });
  await expect.element(token).toHaveAttribute('type', 'password');
  expect(document.querySelector('form')?.method).toBe('post');
});

test('nothing is said of an error that no one foresaw, except that it can be tried again', () => {
  expect(explain(new Error('private details'))).not.toContain('private');
});

test.for([
  ['signing in', <SignInPage key="sign-in" wasSignedIn={Promise.resolve(false)} />],
  ['setup', <SetupPage key="setup" />],
] as const)('%s has no accessibility problems', async ([, page]) => {
  const screen = await render(page);
  await expect.element(screen.getByRole('button')).toBeVisible();

  const { violations } = await axe.run(document.body, {
    rules: { region: { enabled: false } },
  });

  expect(violations).toEqual([]);
});
