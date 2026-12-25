import { type ComponentType, lazy } from 'react';
import { m } from '../paraglide/messages.js';
import { loadLogSheet } from '../screens/log/load-log-sheet.ts';

export type Tab = {
  path: '/' | '/up-next' | '/add' | '/settings';
  /** Its name in the bar, and the heading of its screen. */
  name: () => string;
  /** The screen, without its heading. */
  Screen: ComponentType;
  /** Fetches its code ahead of its first use, so that losing the network does not matter. */
  load?: () => Promise<unknown>;
  /** Fetches what it opens with, when it is about to be pressed. */
  prepare?: () => void;
  /** Does what the tab does, when it is pressed while its screen is already there. */
  again?: () => void;
};

/** A screen in a file of its own, fetched when it is first shown. */
export function screenOf(load: () => Promise<ComponentType>) {
  const asModule = async () => ({ default: await load() });
  return { load: asModule, Screen: lazy(asModule) };
}

/** Heard by the Add screen, which opens its form again. */
export const ADD_AGAIN = 'counterfoil:add';

const loadAdd = () => import('../screens/add.tsx');

export const tabs: readonly Tab[] = [
  {
    path: '/',
    name: m.tab_stubs,
    ...screenOf(async () => (await import('../screens/stubs.tsx')).StubsScreen),
  },
  {
    path: '/up-next',
    name: m.tab_up_next,
    ...screenOf(async () => (await import('../screens/up-next.tsx')).UpNextScreen),
  },
  {
    path: '/add',
    name: m.tab_add,
    // Not fetched ahead of need, as the first load has no room for it.
    Screen: lazy(async () => ({ default: (await loadAdd()).AddScreen })),
    // A failure here is met, and said, when the tab or its form is opened.
    prepare: () => {
      loadAdd().catch(() => {});
      loadLogSheet().catch(() => {});
    },
    again: () => dispatchEvent(new Event(ADD_AGAIN)),
  },
  {
    path: '/settings',
    name: m.tab_settings,
    ...screenOf(async () => (await import('../screens/settings/settings.tsx')).SettingsScreen),
  },
];
