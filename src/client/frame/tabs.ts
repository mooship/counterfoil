import { type ComponentType, lazy } from 'react';
import { m } from '../paraglide/messages.js';
import { StubsScreen } from '../screens/stubs.tsx';

export type Tab = {
  path: '/' | '/up-next' | '/add' | '/settings';
  /** Its name in the bar, and the heading of its screen. */
  name: () => string;
  /** The screen, without its heading. */
  Screen: ComponentType;
  /** Fetches its code, and what it opens with, when it is reached for. Nothing does so sooner. */
  prepare?: () => void;
  /** Does what the tab does, when it is pressed while its screen is already there. */
  again?: () => void;
};

/** A screen in a file of its own, fetched when it is first shown. */
export function screenOf(load: () => Promise<ComponentType>) {
  const asModule = async () => ({ default: await load() });
  // A failure here is met, and said, when the screen is opened.
  return { prepare: () => void load().catch(() => {}), Screen: lazy(asModule) };
}

/** Heard by the Add screen, which opens its form again. */
export const ADD_AGAIN = 'counterfoil:add';

const loadAdd = () => import('../screens/add.tsx');
export const loadSettings = () => import('../screens/settings/settings.tsx');

export const tabs: readonly Tab[] = [
  {
    path: '/',
    name: m.tab_stubs,
    // What the app opens on, so it comes with the app: a file of its own would save nothing.
    Screen: StubsScreen,
  },
  {
    path: '/up-next',
    name: m.tab_up_next,
    ...screenOf(async () => (await import('../screens/up-next.tsx')).UpNextScreen),
  },
  {
    path: '/add',
    name: m.tab_add,
    Screen: lazy(async () => ({ default: (await loadAdd()).AddScreen })),
    // A failure here is met, and said, when the tab or its form is opened.
    prepare: () =>
      void loadAdd()
        .then(({ prepareAdd }) => prepareAdd())
        .catch(() => {}),
    again: () => dispatchEvent(new Event(ADD_AGAIN)),
  },
  {
    path: '/settings',
    name: m.tab_settings,
    ...screenOf(async () => (await loadSettings()).SettingsScreen),
  },
];
