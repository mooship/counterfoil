import { m } from '../paraglide/messages.js';
import type { Page } from './routes.tsx';
import { screenOf } from './tabs.ts';

/** One file for the five, which the first page of Settings fetches, so that they then work offline. */
export const settingsScreens = () => import('../screens/settings/screens.ts');

const under = '/settings' as const;

export const settingsPages: readonly Page[] = [
  {
    path: 'settings/taste-rules',
    name: m.taste_rules_title,
    under,
    ...screenOf(async () => (await settingsScreens()).TasteRulesScreen),
  },
  {
    path: 'settings/activity',
    name: m.activity_title,
    under,
    ...screenOf(async () => (await settingsScreens()).ActivityScreen),
  },
  {
    path: 'settings/apps',
    name: m.apps_title,
    under,
    ...screenOf(async () => (await settingsScreens()).AppsScreen),
  },
  {
    path: 'settings/passkeys',
    name: m.passkeys_title,
    under,
    ...screenOf(async () => (await settingsScreens()).PasskeysScreen),
  },
  {
    path: 'settings/about',
    name: m.about_title,
    under,
    ...screenOf(async () => (await settingsScreens()).AboutScreen),
  },
];
