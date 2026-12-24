/** Where Claude's own apps, on the web, a computer or a phone, all come back to. */
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

/**
 * IPv6's `[::1]` is left out. No content policy can name it, so the browser would
 * block the way back to it.
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

/**
 * A program on the owner's own computer, on any port and path. It takes whichever
 * port is free, so none can be named beforehand (RFC 8252, section 7.3).
 */
export function isLocalRedirect(uri: string): boolean {
  const url = URL.parse(uri);
  return (
    url !== null &&
    // Only one spelling, so that what is checked here is what the browser follows.
    url.href === uri &&
    url.protocol === 'http:' &&
    LOCAL_HOSTS.includes(url.hostname) &&
    !uri.includes('@') &&
    !uri.includes('#')
  );
}

/** Whether an app may ask for the owner to be sent there with the key to the library. */
export function isAllowedRedirect(uri: string, extra: readonly string[]): boolean {
  return uri === CLAUDE || extra.includes(uri) || isLocalRedirect(uri);
}
