import { settingsScreens } from '../../frame/settings-pages.ts';

/**
 * The time zone and the steps to install come with the pages under Settings, so that the first
 * load has neither them nor the sheet, and they then work offline. On its own here, so that a
 * test can have the fetch fail.
 */
export const loadTimeZone = () => settingsScreens();
