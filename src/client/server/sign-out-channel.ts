/* How the open tabs of this app tell each other that the owner has signed out. */

const CHANNEL = 'counterfoil-session';

export function announceSignOut(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('signed-out');
  channel.close();
}

declare global {
  interface Window {
    /** What public/theme.js listens with until the app is there, and what it has heard. */
    earlySignOut?: { channel: BroadcastChannel; isSignedOut: boolean };
  }
}

/** Returns how to stop listening. A sign-out heard before the app was there is told at once. */
export function onSignedOutElsewhere(listener: () => void): () => void {
  const early = window.earlySignOut;
  delete window.earlySignOut;
  // The same channel, as closing it would drop what is on its way.
  const channel = early?.channel ?? new BroadcastChannel(CHANNEL);
  channel.onmessage = listener;
  if (early?.isSignedOut) listener();
  return () => channel.close();
}
