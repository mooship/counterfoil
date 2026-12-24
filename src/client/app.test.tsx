import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import { App } from './app.tsx';

const signedOut = Promise.resolve(false);

test('names the app in its main heading', async () => {
  const screen = await render(<App path="/" wasSignedIn={signedOut} />);

  await expect.element(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Counterfoil');
});

test('opens setup at /setup only', async () => {
  const screen = await render(<App path="/setup" wasSignedIn={signedOut} />);

  await expect.element(screen.getByRole('button', { name: 'Add passkey' })).toBeVisible();
});

test('is compiled by React Compiler', () => {
  expect(App.toString()).toContain('react.memo_cache_sentinel');
});
