import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../design/global.css.ts';
import { InstallSteps } from './install-steps.tsx';

afterEach(() => vi.restoreAllMocks());

const heading = () => page.getByRole('heading', { name: 'Install on your iPhone' });

test('says in steps how to install the app on an iPhone', async () => {
  await render(<InstallSteps />);

  await expect.element(heading()).toBeVisible();
  await expect.element(page.getByText(/Add to Home Screen/)).toBeVisible();
  expect(page.getByRole('listitem').elements()).toHaveLength(4);
});

test('says nothing in the installed app, as the display mode tells it', async () => {
  const real = matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(display-mode: standalone)' ? ({ matches: true } as MediaQueryList) : real(query),
  );

  await render(<InstallSteps />);

  await expect.element(heading()).not.toBeInTheDocument();
});

test('says nothing where Safari says that it was opened from the Home Screen', async () => {
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });

  await render(<InstallSteps />);

  await expect.element(heading()).not.toBeInTheDocument();
  Reflect.deleteProperty(navigator, 'standalone');
});
