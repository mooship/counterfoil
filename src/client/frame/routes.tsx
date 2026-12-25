import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  type RouteComponent,
  type RouterHistory,
} from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { m } from '../paraglide/messages.js';
import { SessionGate } from './session-gate.tsx';
import { settingsPages } from './settings-pages.ts';
import { tabs as appTabs, screenOf, type Tab } from './tabs.ts';

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** The heading of a page that is not a tab. */
    name?: () => string;
    /** The tab it belongs to and takes the place of, which it has a link back to. */
    under?: Tab['path'] | undefined;
    /** The tab that the page stands beside on a wide screen. */
    beside?: Tab['path'] | undefined;
    ownHeading?: boolean | undefined;
  }
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface HistoryState {
    /** The sheet that is open over the page, so that Back closes it. */
    sheet?: string | undefined;
  }
}

/** A page that is not a tab, such as a title's own, drawn in the frame under its name. */
export type Page = {
  /** Under the root, such as `titles/$id`. */
  path: string;
  name: () => string;
  /** The tab that it is a part of, if it is part of one. */
  under?: Tab['path'];
  Screen: ComponentType<{ params: Readonly<Record<string, string>> }>;
  beside?: Tab['path'];
  /** The page draws the `h1` itself, with what `usePageFrame` gives. `name` is for until then. */
  ownHeading?: boolean;
};

const appPages: readonly Page[] = [
  {
    path: 'titles/$id',
    name: m.title_page,
    beside: '/',
    ownHeading: true,
    Screen: lazyRouteComponent(() => import('../screens/title.tsx'), 'TitleScreen'),
  },
  {
    path: 'waiting',
    name: m.waiting_title,
    under: '/',
    ...screenOf(async () => (await import('../screens/waiting.tsx')).WaitingScreen),
  },
  ...settingsPages,
];

/**
 * The addresses of the app. The four tabs have no component of their own: the frame draws
 * them, to keep each alive while another is shown. A test may give other screens for them.
 */
export function createAppRouter({
  history,
  tabs = appTabs,
  pages = appPages,
}: {
  history?: RouterHistory;
  tabs?: readonly Tab[];
  pages?: readonly Page[];
} = {}) {
  // As the document was asked for, before the router tidies it: the headers were chosen by this.
  const openedAt = (history ?? window).location.pathname;
  const root = createRootRoute({ component: Outlet });
  const SetupPage = lazyRouteComponent(() => import('../sign-in/setup-page.tsx'), 'SetupPage');
  const setup = createRoute({
    getParentRoute: () => root,
    path: 'setup',
    component: function Setup() {
      // Only /setup is served with `no-store, no-transform`, and the router would also take
      // addresses that look like it. They are pages that are not there.
      return openedAt === '/setup' ? <SetupPage /> : <SessionGate tabs={tabs} />;
    },
  });
  // Everything that needs a session. Its address stays as it is while the owner signs in.
  const signedIn = createRoute({
    getParentRoute: () => root,
    id: 'signed-in',
    component: () => <SessionGate tabs={tabs} />,
  });
  const under = <Path extends string>(path: Path) =>
    createRoute({ getParentRoute: () => signedIn, path });

  return createRouter({
    routeTree: root.addChildren([
      setup,
      signedIn.addChildren([
        under('/'),
        under('up-next'),
        under('add'),
        under('settings'),
        ...pages.map(({ path, name, Screen, under: tab, beside, ownHeading }) =>
          createRoute({
            getParentRoute: () => signedIn,
            path,
            component: Screen as RouteComponent,
            staticData: { name, under: tab, beside, ownHeading },
          }),
        ),
        // Any other address, which the frame says is not there.
        under('$'),
      ]),
    ]),
    // Or the router would correct /setup/ to /setup in a page that was loaded without its headers.
    trailingSlash: 'preserve',
    // Each page keeps its own place, so the router is not to move it.
    scrollRestoration: () => false,
    // The router's own view transitions stay off, which is its default: React owns them.
    ...(history && { history }),
  });
}
