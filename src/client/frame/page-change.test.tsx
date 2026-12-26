import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { ViewTransition as Carried, startTransition, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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

/** Twelve invented films, each with a page. */
function serve() {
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
    stub: { id: id(index + 101), status: 'want', rating: null, reaction: null, tags: [] },
    lastWatchedOn: null,
  }));
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/sessions') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') return Response.json({ items, next: null });
    const found = items.find(({ title }) => path === `/api/titles/${title.id}`);
    return Response.json(
      found
        ? { ...found, viewings: [], suggestions: [], seasons: [], credits: [] }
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
    await frames();
    expect(sheet.element().contains(onTopOf(sheet.element()))).toBe(true);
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
  ['the bar', 'light'],
  ['the bar', 'dark'],
  ['the strip behind the clock', 'light'],
  ['the strip behind the clock', 'dark'],
  ['what is said at the top', 'light'],
] as const)('a ticket that moves stays under %s, in %s', async ([what, theme]) => {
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
  expect((await painted(place)) === still).toBe(true);
  await letGo(held);

  vi.mocked(document.startViewTransition).mockRestore();
  held = holdAt(0.99);
  history.back();
  await expect.poll(() => held.length).toBe(1);
  expect(isCut()).toBe(true);
  expect((await painted(place)) === still).toBe(true);
});

test('a ticket that moves stays under what was saved, on a wide screen', async () => {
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
  const now = ticketNow(Number(ticket.querySelector('h2')?.textContent?.split(' ')[1]));
  expect(now.top < place.top && now.bottom > place.top && now.right > place.left).toBe(true);
  expect((await painted(place)) === still).toBe(true);
});

test('a sheet that opens while a ticket moves is not under it', async () => {
  const errors = vi.spyOn(console, 'error');
  const { screen, history } = await open();
  await expect.element(stub(screen, 2)).toBeVisible();
  (stub(screen, 2).element() as HTMLElement).click();
  const button = screen.getByRole('button', { name: 'Log a viewing' });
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

const turn = new EventTarget();
function Two({ mounted }: { mounted: boolean }) {
  const [there, setThere] = useState(false);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const go = () => flushSync(() => setSheet(true));
    turn.addEventListener('sheet', go);
    return () => turn.removeEventListener('sheet', go);
  }, []);
  const own = sheet && (
    <Sheet open onOpenChange={() => {}} title="S" closeLabel="Close">
      <p>In it</p>
    </Sheet>
  );
  useEffect(() => {
    const go = () => startTransition(() => setThere(true));
    turn.addEventListener('go', go);
    return () => turn.removeEventListener('go', go);
  }, []);
  return there ? (
    <main>
      <div style={{ height: 300 }} />
      <Carried name="stub-x" share="ticket" default="none">
        <div style={{ height: 100, background: 'pink' }}>There</div>
      </Carried>
      {own}
      {mounted && (
        <Sheet open onOpenChange={() => {}} title="S" closeLabel="Close">
          <p>In it</p>
        </Sheet>
      )}
    </main>
  ) : (
    <Carried name="stub-x" share="ticket" default="none">
      <div style={{ height: 100, background: 'pink' }}>Here</div>
      {own}
    </Carried>
  );
}
test.for([
  'with the page',
  'other root',
  'other root early',
  'early',
  'early microtask',
  'after update',
  'control',
])('PROBE2 %s', async (when) => {
  const out: unknown[] = [when];
  const failed = (event: ErrorEvent) => {
    event.preventDefault();
    out.push('ERROR ' + event.message.slice(0, 60));
  };
  addEventListener('error', failed);
  const original = ViewTransition.prototype.skipTransition;
  vi.spyOn(ViewTransition.prototype, 'skipTransition').mockImplementation(function (
    this: ViewTransition,
  ) {
    out.push(
      'skip by ' + (new Error().stack?.includes('settleTickets') ? 'sheet' : 'react or test'),
    );
    return original.call(this);
  });
  const start = document.startViewTransition.bind(document);
  const screen = await render(<Two mounted={when === 'with the page'} />);
  const place = document.body.appendChild(document.createElement('div'));
  const root = createRoot(place);
  vi.spyOn(document, 'startViewTransition').mockImplementation((options) => {
    const { update, ...rest } = options as StartViewTransitionOptions;
    out.push('start');
    const t = start({
      ...rest,
      update: async () => {
        await update?.();
        out.push('updated, sheets ' + document.querySelectorAll('[role=dialog]').length);
        if (when === 'after update') {
          turn.dispatchEvent(new Event('sheet'));
          out.push('mounted ' + document.querySelectorAll('[role=dialog]').length);
        }
        if (when === 'other root') {
          flushSync(() =>
            root.render(
              <Sheet open onOpenChange={() => {}} title="S" closeLabel="Close">
                <p>In it</p>
              </Sheet>,
            ),
          );
          out.push('mounted ' + document.querySelectorAll('[role=dialog]').length);
        }
      },
    });
    const early = () => {
      turn.dispatchEvent(new Event('sheet'));
      out.push('early mounted ' + document.querySelectorAll('[role=dialog]').length);
    };
    if (when === 'control') queueMicrotask(() => t.skipTransition());
    if (when === 'early') setTimeout(early);
    if (when === 'early microtask') queueMicrotask(early);
    if (when === 'other root early')
      queueMicrotask(() =>
        flushSync(() =>
          root.render(
            <Sheet open onOpenChange={() => {}} title="S" closeLabel="Close">
              <p>In it</p>
            </Sheet>,
          ),
        ),
      );
    t.ready.then(
      () => out.push('ready, sheets ' + document.querySelectorAll('[role=dialog]').length),
      () => out.push('ready rejected'),
    );
    t.finished.then(() => out.push('finished'));
    return t;
  });
  turn.dispatchEvent(new Event('go'));
  await new Promise((r) => setTimeout(r, 1200));
  out.push(screen.getByRole('dialog').elements().length);
  removeEventListener('error', failed);
  root.unmount();
  place.remove();
  throw new Error('PROBE>' + JSON.stringify(out));
});
