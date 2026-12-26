/* How the open tabs of this app tell each other that the owner has signed out. */

const CHANNEL = 'counterfoil-session';

let listening: BroadcastChannel | undefined;

/** `sessionId` is the sign-in that ended, as a tab may only hear of it after another began. */
export function announceSignOut(sessionId: string | undefined): void {
  // By the channel that listens where there is one, as that does not hear itself.
  const channel = listening ?? new BroadcastChannel(CHANNEL);
  channel.postMessage({ sessionId });
  if (channel !== listening) channel.close();
}

/** Returns how to stop listening. */
export function onSignedOutElsewhere(
  listener: (sessionId: string | undefined) => void,
): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  listening = channel;
  channel.onmessage = ({ data }: MessageEvent<{ sessionId?: string }>) => listener(data.sessionId);
  return () => {
    channel.close();
    if (listening === channel) listening = undefined;
  };
}
