import { createElement, type ReactNode } from 'react';

/*
 * The worker and its updates. Fetched after the library is drawn, and the notice with its sheet
 * only once there is something to say, so that the first load carries next to nothing.
 */
const WORKER = '/sw.js';

type Policy = { createScriptURL(input: string): unknown };
/** As much of `window.trustedTypes` as is used, which TypeScript does not declare. */
type Policies = { createPolicy(name: string, rules: { createScriptURL(): string }): Policy };

let policy: Policy | undefined;

/**
 * The content policy requires Trusted Types, and allows one policy of this name. It gives back
 * the worker's address whatever it is handed, so that it can make no other script be run.
 */
function workerAddress(): string {
  const { trustedTypes } = window as { trustedTypes?: Policies };
  if (!trustedTypes) return WORKER;
  policy ??= trustedTypes.createPolicy('service-worker', {
    createScriptURL: () => WORKER,
  });
  // Declared to take only a string, though what the policy made is what it needs.
  return policy.createScriptURL(WORKER) as string;
}

/*
 * Whether a reload would lose words. Each field that is typed into is noted with what it held
 * before. A search is not noted, as nothing typed into it is meant to be kept.
 */
const WORDS =
  'textarea, input:not([type]), input[type="text"], input[type="url"], input[type="email"]';

type Field = HTMLInputElement | HTMLTextAreaElement;
const before = new Map<Field, string>();

function note({ target }: Event) {
  if (!(target instanceof Element && target.matches(WORDS))) return;
  const field = target as Field;
  if (!before.has(field)) before.set(field, field.value);
}

const hasUnsavedWords = () =>
  [...before].some(([field, value]) => field.isConnected && field.value !== value);

/**
 * Registers the worker, and hands `show` what to say when a new version of the app waits to be
 * let in.
 */
export async function register(
  show: (notice: ReactNode) => void,
  container: ServiceWorkerContainer = navigator.serviceWorker,
  reload: () => void = () => location.reload(),
): Promise<void> {
  // Adding it again changes nothing.
  document.addEventListener('beforeinput', note, { capture: true });
  // Without one the app works, and needs a connection to open.
  const registration = await container.register(workerAddress()).catch(() => null);
  if (!registration) return;

  function accept() {
    const waiting = registration?.waiting;
    // Another tab has let it in already.
    if (!waiting) return reload();
    container.addEventListener('controllerchange', () => reload(), { once: true });
    waiting.postMessage('update');
  }

  async function offer() {
    // Without an active worker it is the first install, which is no news.
    if (!(registration?.active && registration.waiting)) return;
    // Fetched only now, as it brings the sheet and its controls.
    const { UpdateNotice } = await import('./update-notice.tsx');
    show(createElement(UpdateNotice, { hasUnsavedWords, onAccept: accept }));
  }

  offer();
  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', offer);
  });
  // An installed app is resumed far more often than it is opened anew, and only that looks.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => {});
  });
}

let started = false;

/** Once for the page, where there can be a worker. */
export function start(show: (notice: ReactNode) => void): void {
  if (started || !('serviceWorker' in navigator)) return;
  started = true;
  register(show);
}
