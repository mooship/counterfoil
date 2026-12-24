import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import { App } from './app.tsx';

test('names the app in its main heading', async () => {
  const screen = await render(<App />);

  await expect.element(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Counterfoil');
});

test('is compiled by React Compiler', () => {
  expect(App.toString()).toContain('react.memo_cache_sentinel');
});
