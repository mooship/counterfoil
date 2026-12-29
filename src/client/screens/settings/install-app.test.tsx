import { Activity } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../../design/global.css.ts';
import { watchForInstallPrompt } from '../../pwa/install-prompt.ts';
import { InstallApp } from './install-app.tsx';

// Listens afresh, with nothing offered.
beforeEach(() => watchForInstallPrompt());

afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ['standalone', 'userAgent', 'vendor', 'maxTouchPoints']) {
    Reflect.deleteProperty(navigator, name);
  }
});

const heading = () => page.getByRole('heading', { name: 'Install the app' });
const button = () => page.getByRole('button', { name: 'Install' });
const otherLine = () =>
  page.getByText('Your browser’s menu may offer to install this.', { exact: false });
const signInAgain = () => page.getByText(/sign in again with your passkey/);

function browser(values: { userAgent: string; vendor: string; maxTouchPoints: number }) {
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(navigator, name, { value, configurable: true });
  }
}

/** What Chrome and Edge send when the app can be installed. */
function offer() {
  let choose: (outcome: 'accepted' | 'dismissed') => void = () => {};
  const userChoice = new Promise<{ outcome: string }>((resolve) => {
    choose = (outcome) => resolve({ outcome });
  });
  const prompt = vi.fn(async () => {});
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt,
    userChoice,
  });
  dispatchEvent(event);
  return { event, prompt, choose };
}

test('says in one line what Chrome may offer, with nothing about signing in again', async () => {
  await render(<InstallApp />);

  await expect.element(heading()).toBeVisible();
  await expect.element(otherLine()).toBeVisible();
  await expect.element(button()).not.toBeInTheDocument();
  await expect.element(signInAgain()).not.toBeInTheDocument();
});

test.for([
  [
    'an iPhone',
    'iPhone',
    'Apple Computer, Inc.',
    5,
    /Share.*three dots.*“Add to Home Screen”.*If there is “Open as Web App”, leave it on/,
  ],
  ['Safari on a Mac', 'Macintosh', 'Apple Computer, Inc.', 0, /File, then “Add to Dock”.*macOS 14/],
  ['Firefox on Windows', 'Windows Firefox/143.0', '', 0, /web app icon in the address bar.*143/],
  ['Firefox on Android', 'Android Firefox/143.0', '', 5, /menu.*Home screen/],
  ['Firefox on Linux', 'Linux Firefox/143.0', '', 0, /cannot be installed here.*works in this tab/],
] as const)(
  'says how in one line for %s',
  async ([name, userAgent, vendor, maxTouchPoints, line]) => {
    browser({ userAgent, vendor, maxTouchPoints });

    await render(<InstallApp />);

    await expect.element(page.getByText(line)).toBeVisible();
    await expect.element(otherLine()).not.toBeInTheDocument();
    expect(signInAgain().elements()).toHaveLength(name === 'an iPhone' ? 1 : 0);
  },
);

test('offers one button for a prompt that came before the screen was opened', async () => {
  const { event, prompt } = offer();

  await render(<InstallApp />);

  await expect.element(button()).toBeVisible();
  await expect.element(otherLine()).not.toBeInTheDocument();
  expect(event.defaultPrevented).toBe(true);
  expect(prompt).not.toHaveBeenCalled();
});

test('offers the button when the prompt comes while the screen is open', async () => {
  await render(<InstallApp />);
  await expect.element(otherLine()).toBeVisible();

  offer();

  await expect.element(button()).toBeVisible();
});

const installing = () => page.getByText('Your browser is installing it.');
const installed = () => page.getByText('Installed.');

test('asks once, and says that the browser is installing when the app is accepted', async () => {
  const { prompt, choose } = offer();
  await render(
    // Room to scroll, so that going back to the top would show.
    <div data-page>
      <h1 tabIndex={-1}>Settings</h1>
      <div style={{ height: '150vh' }} />
      <InstallApp />
      <div style={{ height: '150vh' }} />
    </div>,
  );
  button().element().scrollIntoView({ block: 'center' });
  const scrolled = window.scrollY;

  await button().click();
  await expect.element(button()).toHaveAttribute('aria-busy', 'true');
  await button().click({ force: true });
  choose('accepted');

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('Your browser is installing it.');
  await expect.element(button()).not.toBeInTheDocument();
  await expect.element(heading()).toHaveFocus();
  await expect.element(otherLine()).not.toBeInTheDocument();
  expect(window.scrollY).toBe(scrolled);
  expect(prompt).toHaveBeenCalledOnce();

  dispatchEvent(new Event('appinstalled'));

  await expect.element(installed()).toBeVisible();
  await expect.element(installing()).not.toBeInTheDocument();
});

test.for([
  ['only accepted', false],
  ['installed', true],
] as const)('claims no more than is known on the next visit, once %s', async ([, isHeard]) => {
  const { choose } = offer();
  const first = await render(<InstallApp />);
  await button().click();
  choose('accepted');
  await expect.element(installing()).toBeVisible();
  if (isHeard) dispatchEvent(new Event('appinstalled'));
  await first.unmount();

  await render(<InstallApp />);

  await expect.element(installing()).not.toBeInTheDocument();
  await expect.element(installed()).not.toBeInTheDocument();
  // Known to be installed, there is nothing to offer. Otherwise it is how this browser does it.
  expect(heading().elements()).toHaveLength(isHeard ? 0 : 1);
  expect(otherLine().elements()).toHaveLength(isHeard ? 0 : 1);
});

test('starts a new visit when its tab is left and returned to', async () => {
  const { choose } = offer();
  const view = (mode: 'visible' | 'hidden') => (
    <Activity mode={mode}>
      <InstallApp />
    </Activity>
  );
  const screen = await render(view('visible'));
  await button().click();
  choose('accepted');
  await expect.element(installing()).toBeVisible();

  await screen.rerender(view('hidden'));
  await screen.rerender(view('visible'));

  await expect.element(otherLine()).toBeVisible();
  await expect.element(installing()).not.toBeInTheDocument();
});

test.for(['accepted', 'dismissed'] as const)(
  'keeps to having been installed when the prompt then answers %s',
  async (outcome) => {
    const { choose } = offer();
    await render(<InstallApp />);
    await button().click();

    dispatchEvent(new Event('appinstalled'));
    await expect.element(installed()).toBeVisible();
    choose(outcome);
    // The answer is read a turn later.
    await new Promise((resolve) => setTimeout(resolve));

    await expect.element(installed()).toBeVisible();
    await expect.element(otherLine()).not.toBeInTheDocument();
  },
);

test('falls back to the line when the prompt is dismissed, and keeps the focus there', async () => {
  const { choose } = offer();
  await render(<InstallApp />);

  await button().click();
  choose('dismissed');

  await expect.element(otherLine()).toBeVisible();
  await expect.element(button()).not.toBeInTheDocument();
  await expect.element(heading()).toHaveFocus();
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  await expect.element(page.getByRole('status')).toHaveTextContent('');
});

test('falls back to the line when the browser will not show the prompt', async () => {
  const { prompt } = offer();
  prompt.mockRejectedValue(new DOMException('Used', 'InvalidStateError'));
  await render(<InstallApp />);

  await button().click();

  await expect.element(otherLine()).toBeVisible();
  await expect.element(button()).not.toBeInTheDocument();
});

test('says that it is installed when the browser does it by its own means', async () => {
  offer();
  await render(<InstallApp />);
  await expect.element(button()).toBeVisible();

  dispatchEvent(new Event('appinstalled'));

  await expect.element(installed()).toBeVisible();
  await expect.element(button()).not.toBeInTheDocument();
});

test('says nothing in the installed app, as the display mode tells it', async () => {
  const real = matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(display-mode: standalone)' ? ({ matches: true } as MediaQueryList) : real(query),
  );
  offer();

  await render(<InstallApp />);

  await expect.element(heading()).not.toBeInTheDocument();
});

test('says nothing where Safari says that it was opened from the Home Screen', async () => {
  Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });

  await render(<InstallApp />);

  await expect.element(heading()).not.toBeInTheDocument();
});
