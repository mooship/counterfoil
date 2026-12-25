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
};

function screenOf(load: () => Promise<ComponentType>) {
  const asModule = async () => ({ default: await load() });
  return { load: asModule, Screen: lazy(asModule) };
}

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
    // A failure here is met, and said, when the form is asked for.
    prepare: () => void loadLogSheet().catch(() => {}),
    ...screenOf(async () => (await import('../screens/add.tsx')).AddScreen),
  },
  {
    path: '/settings',
    name: m.tab_settings,
    ...screenOf(async () => (await import('../screens/settings.tsx')).SettingsScreen),
  },
];
