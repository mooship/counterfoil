import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Sheet } from '../components/sheet.tsx';
import '../design/global.css.ts';
import { createQueryClient } from '../server/queries.ts';
import { useSaved } from './page-context.ts';
import { createAppRouter } from './routes.tsx';
import { tabs } from './tabs.ts';

const CLOCK = 59;
const realFetch = window.fetch.bind(window);

beforeEach(async () => {
  await page.viewport(430, 932);
  serve();
});

afterEach(async () => {
  for (const each of moving()) each.finish();
  // Before `fetch` is real again, so that nothing of this test can reach a server.
  await cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

/** As the server does, so that each section gets only its own. */
function inSection<Item extends { stub: { status: string } }>(
  items: readonly Item[],
  init?: RequestInit,
) {
  const { statuses } = JSON.parse(String(init?.body ?? '{}')) as { statuses?: string[] };
  return items.filter(({ stub }) => statuses?.includes(stub.status) ?? true);
}

/** Twelve invented films, each with a page. */
function serve(status: 'watching' | 'watched' = 'watched') {
  const items = Array.from({ length: 12 }, (_, index) => ({
    title: {
      id: id(index + 1),
      kind: 'film',
      name: `Lantern ${index + 1}`,
      originalName: null,
      alternativeNames: [],
      genres: [],
      year: 1998,
      endYear: null,
      originalLanguage: null,
      runtimeMinutes: 90,
      overview: null,
      source: 'manual',
      hasImage: false,
    },
    stub: {
      id: id(index + 101),
      status,
      rating: null,
      reaction: null,
      reasons: [],
      tags: [],
    },
    lastWatchedOn: null,
  }));
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search')
      return Response.json({ items: inSection(items, init), next: null });
    const found = items.find(({ title }) => path === `/api/titles/${title.id}`);
    return Response.json(
      found
        ? {
            ...found,
            // Its page offers “Watched it”, which opens the sheet.
            stub: { ...found.stub, status: 'want' },
            viewings: [],
            suggestions: [],
            seasons: [],
            credits: [],
          }
        : { items: [], next: null },
    );
  });
}

/** Stands in for Up next, and says that something was saved. */
function SaysSaved() {
  const say = useSaved();
  return (
    <button type="button" onClick={() => say({ message: 'Viewing logged.', writeIds: [] })}>
      Say it
    </button>
  );
}

async function open(address = '/') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const screens = tabs.map((tab) =>
    tab.path === '/up-next' ? { path: tab.path, name: tab.name, Screen: SaysSaved } : tab,
  );
  const router = createAppRouter({ history, tabs: screens });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  await document.fonts.ready;
  return { screen, history };
}

type Screen = Awaited<ReturnType<typeof open>>['screen'];

const bar = (screen: Screen) => screen.getByRole('navigation');
const goTo = (screen: Screen, name: string) =>
  (bar(screen).getByRole('link', { name, exact: true }).element() as HTMLElement).click();
const stub = (screen: Screen, end: number) =>
  screen.getByRole('link', { name: `Lantern ${end}`, exact: true });

const frames = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

const moving = () =>
  document
    .getAnimations()
    .filter(({ effect }) =>
      (effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition'),
    );

/** Holds every view transition at one moment of it, given as a share of its length. */
function holdAt(share: number) {
  const held: ViewTransition[] = [];
  const start = document.startViewTransition.bind(document);
  vi.spyOn(document, 'startViewTransition').mockImplementation((options) => {
    const transition = start(options);
    transition.ready
      .then(() => {
        for (const each of moving()) {
          each.pause();
          each.currentTime = share * Number(each.effect?.getComputedTiming().endTime);
        }
        held.push(transition);
      })
      .catch(() => {});
    return transition;
  });
  return held;
}

async function letGo(held: readonly ViewTransition[]) {
  for (const each of moving()) each.finish();
  await Promise.all(held.map(({ finished }) => finished));
  await frames();
}

/** What is painted in a part of the window. */
async function painted({ x, y, width, height }: DOMRect) {
  await frames();
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect();
  const clip = { x: frame.left + x, y: frame.top + y, width, height, scale: 1 };
  const { data } = await cdp().send('Page.captureScreenshot', { format: 'png', clip });
  return data;
}

/** How far the colour of a pixel is from that of one some rows away in the other picture. */
function stepsTo(a: ImageData, b: ImageData, at: number, rows: number) {
  const there = at + rows * a.width * 4;
  if (there < 0 || there >= b.data.length) return Number.POSITIVE_INFINITY;
  return Math.max(
    ...[0, 1, 2].map((part) => Math.abs((a.data[at + part] ?? 0) - (b.data[there + part] ?? 0))),
  );
}

/**
 * Where two pictures differ and by how much, so that a failure says more than that they do. One
 * step of 255 is not a difference: Linux rounds the smooth edge of a round corner that far apart
 * when it draws it from the picture of a transition. Nor is a pixel that is one row away, as words
 * can be drawn a row higher or lower there. A ticket that shows is some 200 steps, over many rows.
 */
async function difference(one: string, other: string) {
  if (one === other) return null;
  const [a, b] = await Promise.all(
    [one, other].map(async (data) => {
      const image = await createImageBitmap(
        await (await realFetch(`data:image/png;base64,${data}`)).blob(),
      );
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context?.drawImage(image, 0, 0);
      return context?.getImageData(0, 0, image.width, image.height) as ImageData;
    }),
  );
  const found = { size: [a?.width, a?.height], pixels: 0, most: 0, rows: [] as number[] };
  for (let at = 0; a && b && at < a.data.length; at += 4) {
    const most = Math.min(stepsTo(a, b, at, 0), stepsTo(a, b, at, -1), stepsTo(a, b, at, 1));
    if (most <= 1) continue;
    found.pixels += 1;
    found.most = Math.max(found.most, most);
    const row = Math.floor(at / 4 / a.width);
    if (found.rows.at(-1) !== row) found.rows.push(row);
  }
  return found.pixels === 0 ? null : found;
}

/** Where the group of the ticket is, as the browser has it now. */
function ticketNow(end: number) {
  const group = getComputedStyle(
    document.documentElement,
    `::view-transition-group(stub-${id(end)})`,
  );
  const { m41: left, m42: top } = new DOMMatrix(group.transform);
  const [width, height] = [group.width, group.height].map(Number.parseFloat) as [number, number];
  return {
    top,
    bottom: top + height,
    right: left + width,
    middle: [left + width / 2, top + height / 2] as const,
  };
}

/** The part of the page that can be pressed there, which is what lies on top. */
const onTopOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return document.elementFromPoint(x + width / 2, y + height / 2);
};

const looks = [
  ['light', 'no-preference'],
  ['dark', 'no-preference'],
  ['light', 'reduce'],
] as const;

async function look(theme: string, motion: string) {
  document.documentElement.dataset['theme'] = theme;
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: motion }],
  });
}

test.for(looks)(
  'tabs change at once from a scrolled page, in %s with motion %s',
  async ([theme, motion]) => {
    await look(theme, motion);
    const { screen } = await open();
    await expect.element(stub(screen, 1)).toBeVisible();
    window.scrollTo(0, 230);
    holdAt(0.5);

    goTo(screen, 'Settings');

    await expect.element(screen.getByRole('heading', { level: 1, name: 'Settings' })).toHaveFocus();
    expect(document.startViewTransition).not.toHaveBeenCalled();
    expect(
      bar(screen)
        .element()
        .contains(onTopOf(bar(screen).element())),
    ).toBe(true);
  },
);

test.for(looks)(
  'nothing of the page is over the Add sheet as it opens, in %s with motion %s',
  async ([theme, motion]) => {
    await look(theme, motion);
    const { screen } = await open();
    await expect.element(stub(screen, 1)).toBeVisible();
    const sheet = screen.getByRole('dialog');
    // Once before, so that its code is there and it opens as the tab changes.
    goTo(screen, 'Add');
    await expect.element(sheet).toBeVisible();
    await screen.getByRole('button', { name: 'Close' }).click();
    await expect.poll(() => sheet.elements()).toEqual([]);
    goTo(screen, 'Stubs');
    await expect.element(stub(screen, 1)).toBeVisible();
    window.scrollTo(0, 230);
    holdAt(0.5);

    goTo(screen, 'Add');

    await expect.element(sheet).toBeInTheDocument();
    // Its middle is in the window once it has come up.
    await expect.poll(() => sheet.element().contains(onTopOf(sheet.element()))).toBe(true);
    expect(document.startViewTransition).not.toHaveBeenCalled();
  },
);

/** Scrolls until the bottom of the window, or its top, cuts through a stub. */
async function cutThrough(screen: Screen, end: number, edge: number) {
  const ticket = stub(screen, end).element().closest('article') as Element;
  ticket.scrollIntoView({ block: 'center' });
  await frames();
  const { top, height } = ticket.getBoundingClientRect();
  window.scrollBy(0, top + height / 2 - edge);
  await frames();
}

test.for([
  ['the bar', 'light', 'watched'],
  ['the bar', 'light', 'watching'],
  ['the bar', 'dark', 'watched'],
  ['the bar', 'dark', 'watching'],
  ['the strip behind the clock', 'light', 'watching'],
  ['the strip behind the clock', 'dark', 'watched'],
  ['what is said at the top', 'light', 'watching'],
] as const)('a ticket that moves stays under %s, in %s, if %s', async ([what, theme, status]) => {
  serve(status);
  await look(theme, 'no-preference');
  await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets: { top: CLOCK, bottom: 34 } });
  const { screen, history } = await open();
  await expect.element(stub(screen, 6)).toBeVisible();
  if (what === 'what is said at the top') onlineManager.setOnline(false);
  const notice = screen.getByText(/You are offline/);
  if (what === 'what is said at the top') await expect.element(notice).toBeInTheDocument();
  // Down the page, where the notice sticks.
  await cutThrough(screen, 6, 400);
  const places = {
    'the bar': () => bar(screen).element().getBoundingClientRect(),
    'the strip behind the clock': () => new DOMRect(0, 0, 430, CLOCK),
    'what is said at the top': () => notice.element().getBoundingClientRect(),
  };
  const place = places[what]();
  const edge = what === 'the bar' ? place.top : place.bottom;
  await cutThrough(screen, 6, edge);
  const still = await painted(place);
  let held = holdAt(0);
  const isCut = () => {
    const { top, bottom } = ticketNow(6);
    return top < edge && bottom > edge;
  };

  (stub(screen, 6).element() as HTMLElement).click();
  await expect.poll(() => held.length).toBe(1);
  expect(isCut()).toBe(true);
  expect(await difference(await painted(place), still)).toBeNull();
  await letGo(held);

  vi.mocked(document.startViewTransition).mockRestore();
  held = holdAt(0.99);
  history.back();
  await expect.poll(() => held.length).toBe(1);
  expect(isCut()).toBe(true);
  expect(await difference(await painted(place), still)).toBeNull();
});

test.for(['watched', 'watching'] as const)(
  'a ticket that moves stays under what was saved, on a wide screen, if %s',
  async (status) => {
    serve(status);
    await page.viewport(1200, 500);
    const { screen } = await open('/up-next');
    await screen.getByRole('button', { name: 'Say it' }).click();
    const saved = screen.getByRole('region', { name: 'Last change' });
    await expect.element(saved.getByRole('button')).toBeVisible();
    goTo(screen, 'Stubs');
    await expect.element(stub(screen, 3)).toBeVisible();
    const place = saved.element().getBoundingClientRect();
    const ticket = [...document.querySelectorAll('article')].findLast(
      (each) => each.getBoundingClientRect().right > place.left + 20,
    ) as HTMLElement;
    const { top, height } = ticket.getBoundingClientRect();
    window.scrollBy(0, top + height / 2 - place.top);
    await frames();
    const still = await painted(place);
    const held = holdAt(0);

    ticket.querySelector('a')?.click();

    await expect.poll(() => held.length).toBe(1);
    const now = ticketNow(Number(ticket.querySelector('h3, h4')?.textContent?.split(' ')[1]));
    expect(now.top < place.top && now.bottom > place.top && now.right > place.left).toBe(true);
    expect(await difference(await painted(place), still)).toBeNull();
  },
);

/** Which of the two pictures of a part of the page is drawn, as the browser has it now. */
function drawn(name: string) {
  const [before, after] = ['old', 'new'].map((which) => {
    const style = getComputedStyle(document.documentElement, `::view-transition-${which}(${name})`);
    return style.display !== 'none' && style.animationName === 'none' && style.opacity === '1';
  });
  return { before, after };
}

// WebKit paints nothing for the new picture of the bar after Back to a scrolled list, so what is
// there on both sides is drawn from the old one. Chromium draws either, so this reads the styles.
test('what lies over a moving ticket is drawn as it was, where it was there before', async () => {
  await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets: { top: CLOCK, bottom: 34 } });
  const { screen, history } = await open();
  await expect.element(stub(screen, 6)).toBeVisible();
  await cutThrough(screen, 6, 400);
  let held = holdAt(0.5);
  (stub(screen, 6).element() as HTMLElement).click();
  await expect.poll(() => held.length).toBe(1);
  await letGo(held);
  vi.mocked(document.startViewTransition).mockRestore();
  held = holdAt(0.5);

  history.back();

  await expect.poll(() => held.length).toBe(1);
  expect(drawn('foot')).toEqual({ before: true, after: false });
  expect(drawn('clock')).toEqual({ before: true, after: false });
  // The bar is at the foot of its group, so that what was said above it does not move it.
  const old = getComputedStyle(document.documentElement, '::view-transition-old(foot)');
  expect(old.bottom).toBe('0px');
});

test('the tab that a page is opened from keeps its mark for the picture of the bar', async () => {
  const { screen } = await open();
  await expect.element(stub(screen, 6)).toBeVisible();
  const list = bar(screen).getByRole('link', { name: 'Stubs' });
  const start = document.startViewTransition.bind(document);
  const marks: (string | null)[] = [];
  vi.spyOn(document, 'startViewTransition').mockImplementation((change) => {
    marks.push(list.element().getAttribute('aria-current'));
    return start(change);
  });

  (stub(screen, 6).element() as HTMLElement).click();

  await expect.poll(() => marks).toEqual(['true']);
});

// Such as what was last saved, on a wide screen, or what is said when the server is not reached.
test('what lies over a moving ticket on one side only is drawn if it comes, and not if it goes', async () => {
  const still = (name: string) => {
    const element = document.createElement('p');
    Object.assign(element.style, { viewTransitionName: name, viewTransitionClass: 'still' });
    element.textContent = name;
    return element;
  };
  const goes = document.body.appendChild(still('goes'));
  const comes = still('comes');
  onTestFinished(() => comes.remove());

  const transition = document.startViewTransition(() => {
    goes.remove();
    document.body.append(comes);
  });
  await transition.ready;

  expect(drawn('comes').after).toBe(true);
  expect(drawn('goes').before).toBe(false);
});

test('a sheet that opens while a ticket moves is not under it', async () => {
  const errors = vi.spyOn(console, 'error');
  const { screen, history } = await open();
  await expect.element(stub(screen, 2)).toBeVisible();
  (stub(screen, 2).element() as HTMLElement).click();
  const button = screen.getByRole('button', { name: 'Watched it' });
  const sheet = screen.getByRole('dialog');
  // Once before, so that its code is there and it opens before the ticket has come.
  await button.click();
  await expect.element(sheet).toBeVisible();
  await screen.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => sheet.elements()).toEqual([]);
  history.back();
  await expect.element(stub(screen, 2)).toHaveFocus();
  const held = holdAt(0.5);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => held.length).toBe(1);
  const { middle } = ticketNow(2);
  // What is over the page belongs to the root of it, and to no element.
  expect(document.elementFromPoint(...middle)).toBe(document.documentElement);

  (button.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');

  await expect.element(sheet).toBeInTheDocument();
  await expect.poll(() => document.elementFromPoint(...middle)).not.toBe(document.documentElement);
  expect(errors).not.toHaveBeenCalled();
});

test('a sheet that opens before the change of screen is ready lets it be ready, and ends it', async () => {
  // The screen is not yet the new one, as it is while React is still at it.
  const { promise, resolve } = Promise.withResolvers<void>();
  const transition = document.startViewTransition(() => promise);
  const place = document.body.appendChild(document.createElement('div'));
  const root = createRoot(place);
  onTestFinished(() => {
    root.unmount();
    place.remove();
  });
  flushSync(() =>
    root.render(
      <Sheet open onOpenChange={() => {}} title="Invented" closeLabel="Close">
        <p>In the sheet</p>
      </Sheet>,
    ),
  );
  resolve();

  // Skipped before this, it is refused, which React reports as an error.
  await expect(transition.ready).resolves.toBeUndefined();

  expect(moving()).toEqual([]);
  const sheet = page.getByRole('dialog').element();
  await expect.poll(() => sheet.contains(onTopOf(sheet))).toBe(true);
});
