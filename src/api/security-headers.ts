/** On every response. `public/_headers` repeats them for static files, and a test compares the two. */
export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "require-trusted-types-for 'script'",
    // The one policy there is, which src/client/pwa/register.ts makes to register the worker.
    'trusted-types service-worker',
  ].join('; '),
  'Strict-Transport-Security': 'max-age=63072000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
} as const;

/** Where Cloudflare Web Analytics gets its script. See docs/data-sources.md. */
const ANALYTICS_SCRIPT_HOST = 'https://static.cloudflareinsights.com';

/**
 * The policy of the pages that may carry analytics: the app's screens, written by the build,
 * and /privacy, never /authorize, /setup or /api. The script that Cloudflare injects reports to this site's
 * own /cdn-cgi/rum, which `connect-src 'self'` already allows.
 */
export function pagePolicy(webAnalytics: boolean): string {
  const policy = securityHeaders['Content-Security-Policy'];
  return webAnalytics
    ? policy.replace("script-src 'self'", `script-src 'self' ${ANALYTICS_SCRIPT_HOST}`)
    : policy;
}

/** In `Cache-Control`, it keeps Cloudflare from adding its script to a page, and from compressing it. */
export const UNCHANGED = 'no-transform';
