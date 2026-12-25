/*
 * The addresses of the app's own screens, which the Worker answers so that their policy can
 * follow the settings. wrangler.jsonc lists the same ones, and a test compares the two.
 * Any other address gets the app as a plain file, with the strict policy of public/_headers.
 */
export const appPagePaths = ['/', '/up-next', '/add', '/settings', '/titles/*'];
