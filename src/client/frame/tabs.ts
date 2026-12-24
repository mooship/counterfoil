import { lazyRouteComponent } from '@tanstack/react-router';
import type { ComponentType } from 'react';
import { m } from '../paraglide/messages.js';

export type Tab = {
  path: '/' | '/up-next' | '/add' | '/settings';
  /** Its name in the bar, and the heading of its screen. */
  name: () => string;
  /** The screen, without its heading. */
  Screen: ComponentType;
};

export const tabs: readonly Tab[] = [
  {
    path: '/',
    name: m.tab_stubs,
    Screen: lazyRouteComponent(() => import('../screens/stubs.tsx'), 'StubsScreen'),
  },
  {
    path: '/up-next',
    name: m.tab_up_next,
    Screen: lazyRouteComponent(() => import('../screens/up-next.tsx'), 'UpNextScreen'),
  },
  {
    path: '/add',
    name: m.tab_add,
    Screen: lazyRouteComponent(() => import('../screens/add.tsx'), 'AddScreen'),
  },
  {
    path: '/settings',
    name: m.tab_settings,
    Screen: lazyRouteComponent(() => import('../screens/settings.tsx'), 'SettingsScreen'),
  },
];
