import { type ComponentType, lazy } from 'react';
import { m } from '../paraglide/messages.js';

export type Tab = {
  path: '/' | '/up-next' | '/add' | '/settings';
  /** Its name in the bar, and the heading of its screen. */
  name: () => string;
  /** The screen, without its heading. */
  Screen: ComponentType;
  /** Fetches its code ahead of its first use, so that losing the network does not matter. */
  load?: () => Promise<unknown>;
};

/** A screen in a file of its own, fetched when it is first shown. */
export function screenOf(load: () => Promise<ComponentType>) {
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
    ...screenOf(async () => (await import('../screens/add.tsx')).AddScreen),
  },
  {
    path: '/settings',
    name: m.tab_settings,
    ...screenOf(async () => (await import('../screens/settings/settings.tsx')).SettingsScreen),
  },
];
