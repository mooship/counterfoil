/*
 * The browser's offer to install the app. Chrome and Edge send it once, as the page loads, which
 * can be long before Settings is opened, so it is listened for from the start and kept here.
 */

/** As much of the event as is used, which TypeScript does not declare. */
type PromptEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: string }>;
};

// Accepted is only that the browser was told to go ahead. Installed is that it says it has.
type InstallOffer = 'none' | 'offered' | 'asking' | 'accepted' | 'installed';

let kept: PromptEvent | undefined;
let offer: InstallOffer = 'none';
const listeners = new Set<() => void>();

function become(next: InstallOffer) {
  offer = next;
  for (const listener of listeners) listener();
}

function keep(event: Event) {
  // So that the browser shows nothing of its own, and the button in Settings can ask.
  event.preventDefault();
  kept = event as PromptEvent;
  become('offered');
}

function installed() {
  kept = undefined;
  become('installed');
}

/** Starts again with nothing offered. */
export function watchForInstallPrompt(): void {
  kept = undefined;
  become('none');
  addEventListener('beforeinstallprompt', keep);
  addEventListener('appinstalled', installed);
}

export const readInstallOffer = () => offer;

export function onInstallOffer(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows the browser's prompt. Each offer can be used once. */
export async function askToInstall(): Promise<void> {
  const event = kept;
  if (!event) return;
  kept = undefined;
  become('asking');
  let outcome: string | undefined;
  try {
    await event.prompt();
    ({ outcome } = await event.userChoice);
  } catch {
    // A prompt that cannot be shown is as good as one turned down.
  }
  // Unless the browser has said something newer meanwhile.
  if (readInstallOffer() === 'asking') become(outcome === 'accepted' ? 'accepted' : 'none');
}
