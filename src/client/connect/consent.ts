import type { Consent } from '#domain/consent.ts';

/** What the page shows. Only the browser knows that the owner has been here before. */
export type ConsentView = Consent | { kind: 'answered' };

/** Holds the request that was answered last, for as long as this tab is open. */
const ANSWERED = 'answered-request';

/**
 * What the Worker wrote into the page at /authorize. Other pages have none. Going back
 * after an answer brings the same request again, which the Worker cannot tell from the
 * first time, and which an app takes no second answer to.
 */
export function readConsent(page: Document, query: string): ConsentView | undefined {
  const data = page.getElementById('consent')?.textContent;
  if (!data) return undefined;
  const consent = JSON.parse(data) as Consent;
  // The answer was refused, so the request is still open.
  if (consent.kind === 'problem') sessionStorage.removeItem(ANSWERED);
  if (consent.kind === 'ask' && sessionStorage.getItem(ANSWERED) === query)
    return { kind: 'answered' };
  return consent;
}

/**
 * Leaves the page by sending a form. `fetch` would not do, because the answer
 * sends the browser itself on to the app.
 */
export function leaveWith(fields: { query: string } & Record<string, string>): void {
  sessionStorage.setItem(ANSWERED, fields.query);
  const form = document.createElement('form');
  form.method = 'post';
  form.action = '/authorize';
  form.hidden = true;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}
