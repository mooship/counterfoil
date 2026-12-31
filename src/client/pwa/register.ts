import { buttonClass } from '../components/button.tsx';
import { mayReload } from '../frame/use-fetched.ts';
import { m } from '../paraglide/messages.js';
import * as styles from './update-notice.css.ts';

/*
 * The worker and its updates. All of it is fetched after the library is drawn, so that the first
 * load carries next to nothing. The notice is two elements, and needs no component.
 */
const WORKER = '/sw.js';

/** Fetched in one go with the worker's code, as both wait until the library is drawn. */
export { keepLibrary } from '../offline/keep.ts';

/** The frame's element for the notice, which is there before there is anything to announce. */
const SLOT = 'update';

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

let watching: MutationObserver | undefined;

/** `onAccept` loads the new version, which is only ever done when the owner asks. */
function showUpdate(onAccept: () => void) {
  const notice = document.createElement('div');
  notice.className = styles.notice;
  const words = document.createElement('p');
  words.textContent = m.update_ready();
  const update = document.createElement('button');
  update.type = 'button';
  update.className = buttonClass({ kind: 'quiet' });
  update.textContent = m.update_action();
  update.addEventListener('click', onAccept);
  notice.append(words, update);

  // The frame is drawn anew after signing in, so the offer is kept and put in whenever there is
  // an empty place for it. Not behind a sheet, where it would not be announced.
  function fill() {
    const slot = document.getElementById(SLOT);
    if (slot && !slot.firstChild && !document.querySelector('[role="dialog"]')) slot.append(notice);
  }
  watching?.disconnect();
  watching = new MutationObserver(fill);
  watching.observe(document.body, { childList: true, subtree: true });
  fill();
}

/** Registers the worker, and says when a new version of the app waits to be let in. */
export async function register(
  container: ServiceWorkerContainer = navigator.serviceWorker,
  reload: () => void = () => location.reload(),
): Promise<void> {
  watching?.disconnect();
  // Without one the app works, and needs a connection to open.
  const registration = await container.register(workerAddress()).catch(() => null);
  if (!registration) return;

  function accept() {
    if (!mayReload()) return;
    const waiting = registration?.waiting;
    // Another tab has let it in already.
    if (!waiting) return reload();
    container.addEventListener('controllerchange', () => reload(), { once: true });
    waiting.postMessage('update');
  }

  function offer() {
    // Without an active worker it is the first install, which is no news.
    if (registration?.active && registration.waiting) showUpdate(accept);
  }

  // One may be on its way already, and then 'updatefound' has been and gone.
  const watch = () => registration.installing?.addEventListener('statechange', offer);
  offer();
  watch();
  registration.addEventListener('updatefound', watch);
  // An installed app is resumed far more often than it is opened anew, and only that looks.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => {});
  });
}

let started = false;

/** Once for the page, where there can be a worker. */
export function start(): void {
  if (started || !('serviceWorker' in navigator)) return;
  started = true;
  register();
}
