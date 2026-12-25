/**
 * The pages under Settings and the time zone section, in one file of their own, so that the
 * first load has neither them nor their sheet, and they then work offline.
 */
export const loadScreens = () => import('./screens.ts');

/** On its own here, so that a test can have the fetch fail. */
export const loadTimeZone = async () => (await loadScreens()).TimeZone;
