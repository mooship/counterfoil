import { m } from '../paraglide/messages.js';
import type { Page } from './routes.tsx';
import { loadSettings, screenOf } from './tabs.ts';

/**
 * By way of the screen of Settings, which the first load can already name. What the eight pages
 * import is then listed with that screen, and not in the first load. The first page of Settings
 * fetches them all, so that they then work offline.
 */
const screens = async () => (await loadSettings()).loadScreens();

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
    path: 'settings/export',
    name: m.export_title,
    under,
    ...screenOf(async () => (await screens()).ExportScreen),
  },
  {
    path: 'settings/import',
    name: m.import_title,
    under,
    ...screenOf(async () => (await screens()).ImportScreen),
  },
  {
    path: 'settings/about',
    name: m.about_title,
    under,
    ...screenOf(async () => (await screens()).AboutScreen),
  },
  {
    path: 'settings/delete',
    name: m.delete_title,
    under,
    ...screenOf(async () => (await screens()).DeleteScreen),
  },
];
