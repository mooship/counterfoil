/**
 * The pages under Settings, the time zone section and the steps to install, in one file of their
 * own, so that the first load has none of them, and they then work offline.
 */
export const loadScreens = () => import('./screens.ts');

/** On its own here, so that a test can have the fetch fail. */
export const loadTimeZone = () => loadScreens();
