import type { Consent } from '#domain/consent.ts';

/** What the Worker wrote into the page at /authorize. Other pages have none. */
export function readConsent(page: Document): Consent | undefined {
  const data = page.getElementById('consent')?.textContent;
  return data ? (JSON.parse(data) as Consent) : undefined;
}

/**
 * Leaves the page by sending a form. `fetch` would not do, because the answer
 * sends the browser itself on to the app.
 */
export function leaveWith(fields: Record<string, string>): void {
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
