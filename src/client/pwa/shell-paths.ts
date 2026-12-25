/**
 * The addresses of the app's screens, which alone the service worker may answer with the app.
 * A list of what it may, rather than of what it may not, so that an address which the server
 * gains is left alone by it. /setup is not here, as its headers are its own.
 */
export const shellPaths = /^\/(?:|up-next|add|waiting|settings(?:\/[^/]+)?|titles\/[^/]+)$/;
