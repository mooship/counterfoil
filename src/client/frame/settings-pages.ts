import { m } from '../paraglide/messages.js';
import type { Page } from './routes.tsx';
import { screenOf } from './tabs.ts';

/** In one file with the tab, whose code the frame fetches early, so they work offline as soon as it does. */
const screens = () => import('../screens/settings/screens.ts');

const under = '/settings' as const;

export const settingsPages: readonly Page[] = [
  {
    path: 'settings/taste-rules',
    name: m.taste_rules_title,
    under,
    ...screenOf(async () => (await screens()).TasteRulesScreen),
  },
  {
    path: 'settings/activity',
    name: m.activity_title,
    under,
    ...screenOf(async () => (await screens()).ActivityScreen),
  },
  {
    path: 'settings/apps',
    name: m.apps_title,
    under,
    ...screenOf(async () => (await screens()).AppsScreen),
  },
  {
    path: 'settings/passkeys',
    name: m.passkeys_title,
    under,
    ...screenOf(async () => (await screens()).PasskeysScreen),
  },
  {
    path: 'settings/about',
    name: m.about_title,
    under,
    ...screenOf(async () => (await screens()).AboutScreen),
  },
];
