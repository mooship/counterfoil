/* The set-up that the tests of what is kept on the device share. */

import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { createElement } from 'react';
import { expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';
import type { Bodies, Change, Kind } from './change.ts';
import { amend, read, readAll } from './device.ts';
import { changeOf } from './make-change.ts';
import { HELD, type Held } from './queue.ts';

export const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
export const at = '2026-12-20T18:30:00.000Z';

export function entry(end: number, name: string, version = 3) {
  const title = { id: id(end), kind: 'film', name, year: 2011, endYear: null, genres: [] };
  return {
    title: { ...title, originalName: null, alternativeNames: [], hasImage: false },
    stub: {
      ...{ id: id(end + 100), titleId: id(end), status: 'watched', rating: null, reaction: null },
      ...{ whereWatched: null, colour: null, tags: [], version, createdAt: at, updatedAt: at },
    },
    viewings: [
      {
        ...{ id: id(end + 200), stubId: id(end + 100), createdAt: at, updatedAt: at },
        ...{ watchedOn: '2026-12-01', datePrecision: 'day', seasonNumber: null },
        ...{ completed: true, rating: 6 as number | null, reaction: null },
      },
    ],
    ...{ suggestions: [], seasons: [], credits: [] },
  };
}
export type Entry = ReturnType<typeof entry>;
export type Sent = { request: string; key: string | null; body: Record<string, unknown> };

const inAMonth = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

/** The server's answer to whoever is signed in. */
export const signedIn = (over: { passkeyId?: string; expiresAt?: string } = {}) => {
  const session = { id: 'here', isCurrent: true, createdAt: at, lastUsedAt: at };
  return Response.json({
    sessions: [{ ...session, passkeyId: 'phone', expiresAt: inAMonth(), ...over }],
  });
};

/** The answer to a write that has one item, once it is done. */
export const done = (over: object = {}) => ({
  ...{ ok: true, outcome: 'saved', notSaved: [], wasUndone: false, writeId: id(900) },
  ...{ records: [], ...over },
});

/** A server with one owner, whose passkey is `phone`. */
export function serve(over: Partial<ReturnType<typeof world>> = {}) {
  const state = { ...world(), ...over };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (state.isDown) throw new TypeError('Failed to fetch');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/api/sign-out') return new Response(null, { status: 204 });
    if (!state.passkey) return refusal('not_signed_in', 401);
    if (path === '/api/sessions') {
      return signedIn({ passkeyId: state.passkey, expiresAt: state.expiresAt });
    }
    if (path === '/api/passkeys') {
      const named = (each: string) => ({ id: each, name: each, createdAt: at, lastUsedAt: at });
      return Response.json({ passkeys: state.passkeys.map(named) });
    }
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (/new-seasons|suggestions.open/.test(path)) return Response.json({ items: [], next: null });
    if (path === '/api/stubs/search') {
      const items = state.entries.map(({ title, stub }) => ({ title, stub, lastWatchedOn: null }));
      return Response.json({ items, next: null });
    }
    if (method === 'GET') {
      const found = state.entries.find(({ title }) => path === `/api/titles/${title.id}`);
      return found ? Response.json(found) : refusal('title_not_found', 404);
    }
    const key = new Headers(init?.headers).get('Idempotency-Key');
    const one = { request: `${method} ${path}`, key, body };
    state.sent.push(one);
    return (await state.write(one, state.sent.length)) ?? saved(one);
  });
  return state;
}

export const world = () => ({
  isDown: false,
  expiresAt: inAMonth(),
  passkey: 'phone' as string | null,
  passkeys: ['phone'],
  entries: [entry(1, 'The Lamp Room')] as Entry[],
  sent: [] as Sent[],
  write: (() => undefined) as (
    sent: Sent,
    count: number,
  ) => Response | Promise<Response> | undefined,
});

export const refusal = (code: string, status = 409, current: object[] = []) =>
  Response.json({ error: { code, message: 'No.', current } }, { status });

/** As the server answers what it has done. */
export function saved({ request }: Sent) {
  const records = [
    { entity: 'title', record: { ...entry(50, 'Made').title } },
    { entity: 'viewing', record: { ...entry(1, '').viewings[0], id: id(300) } },
    { entity: 'stub', record: { ...entry(1, '').stub, version: 4 } },
  ];
  const isBatch = /viewings|stubs|suggestions/.test(request) && request !== 'PATCH /api/viewings';
  return Response.json(isBatch ? { items: [done({ records })] } : done({ records }));
}

export async function open(address = '/') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const queryClient = createQueryClient();
  const screen = await render(
    createElement(App, { router: createAppRouter({ history }), queryClient }),
  );
  return { screen, history, queryClient };
}
export type Screen = Awaited<ReturnType<typeof open>>['screen'];

export const held = () => read<Held>('changes', HELD);
export const queued = () => held().then((all) => all?.queue ?? []);
/** Whose library is on the device. */
export const owner = () => held().then((all) => all?.owner);
export function returnToApp(): void {
  dispatchEvent(new Event('focus'));
}
/** Tells this page that a sign-in has ended, as another tab would. */
export function hearSignOut(sessionId: string) {
  const tab = new BroadcastChannel('counterfoil-session');
  tab.postMessage({ sessionId });
  tab.close();
}
/** Tells this page what another tab would. */
export function hearFromTab(hasSent = false) {
  const tab = new BroadcastChannel('counterfoil-changes');
  tab.postMessage(hasSent);
  tab.close();
}
export const button = (screen: Screen, name: string | RegExp) =>
  screen.getByRole('button', { name, exact: typeof name === 'string' });

export const lamp = {
  titleId: id(1),
  name: 'The Lamp Room',
  kind: 'film',
  year: 2011,
  endYear: null,
} as const;

/** Puts a change where an earlier visit would have left it. */
export async function left<Each extends Kind>(
  kind: Each,
  body: Bodies[Each],
  over: Partial<Change> = {},
  about: typeof lamp | (Omit<typeof lamp, 'name'> & { name: string }) = lamp,
) {
  const change = { ...changeOf(kind, about, body), library: 'phone', ...over } as Change;
  await amend<Held>('changes', HELD, (all) => ({
    ...(all ?? { owner: null, made: [] }),
    queue: [...(all?.queue ?? []), change],
  }));
  return change;
}
export const viewing = { viewings: [{ titleId: id(1) }] };
export const edit = { viewingId: id(201), seen: { id: id(101), version: 3 }, rating: 9 };

/** Opens the app once, so that the library is on the device, and closes it. */
export async function visit() {
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await expect.poll(async () => (await readAll('library')).length).toBeGreaterThan(0);
  await expect.poll(() => owner()).toBeTruthy();
  await cleanup();
}

/** As the browser says it, also to an app that is only then opened. */
export function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onlineManager.setOnline(false);
}
export function comeBack() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  dispatchEvent(new Event('online'));
}

/** Puts the page back as it was before a test. */
export async function reset() {
  await cleanup();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}
