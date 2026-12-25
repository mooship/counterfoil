/**
 * The sign-in page, which whoever is signed in does not wait for. On its own here, so that a
 * test can have the fetch fail.
 */
export const loadSignInPage = async () => (await import('../sign-in/sign-in-page.tsx')).SignInPage;
