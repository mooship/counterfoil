import { settingsScreens } from '../../frame/settings-pages.ts';

/**
 * The section comes with the pages under Settings, so that the first load has neither it nor
 * its sheet, and they then work offline. On its own here, so that a test can have the fetch
 * fail.
 */
export const loadTimeZone = async () => (await settingsScreens()).TimeZone;
