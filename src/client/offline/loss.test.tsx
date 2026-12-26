import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { leaveSession } from '../server/queries.ts';
import { amend, readAll } from './device.ts';
import { changeOf } from './make-change.ts';
import { noteEnded } from './owner.ts';
import { HELD, type Held, readHeld } from './queue.ts';
import { correct, flush, submit, undo } from './send.ts';
import {
  at,
  button,
  edit,
  entry,
  hearFromTab,
  held,
  id,
  lamp,
  left,
  open,
  queued,
  refusal,
  reset,
  returnToApp,
  type Screen,
  saved,
  serve,
  viewing,
  visit,
} from './test-setup.ts';

/* What must never happen to a change: lost, sent twice, sent after an undo, or sent elsewhere. */

beforeEach(() => page.viewport(430, 900));
afterEach(reset);

const turns = async (count: number) => {
  for (let turn = 0; turn < count; turn += 1) await new Promise((next) => setTimeout(next, 0));
};
const shows = (screen: Screen, text: string | RegExp) =>
  expect.element(screen.getByText(text)).toBeVisible();

/** An answer that comes when the test says so. */
function holdBack(server: ReturnType<typeof serve>) {
  const { promise, resolve } = Promise.withResolvers<void>();
  onTestFinished(() => resolve());
  server.write = async (one) => {
    await promise;
    return saved(one);
  };
  return resolve;
}

describe('two things at once', () => {
  test('what was undone is never sent after it, whenever that falls', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    server.write = () => undefined;

    for (let wait = 0; wait < 12; wait += 1) {
      server.sent.length = 0;
      const change = await left('log', viewing);
      const sending = flush(queryClient);
      await turns(wait % 6);
      const undone = undo(queryClient, change.id);
      const answer = await undone;
      await sending;
      const requests = server.sent.map(({ request }) => request);
      const isDropped = answer.state === 'done' && answer.replies.length === 0;
      // Either it never left, or its undo followed it.
      expect(requests).toEqual(isDropped ? [] : ['POST /api/viewings', 'POST /api/changes/undo']);
      expect(await queued()).toEqual([]);
    }
  });

  test('a viewing that is on its way is not put right in the queue, by a page that did not know', async () => {
    const server = serve();
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const answer = holdBack(server);
    const change = await left('log', viewing);
    const sending = flush(queryClient);
    await expect.poll(() => server.sent).toHaveLength(1);

    await correct(queryClient, change.id, (each) => each);

    expect((await queued())[0]).toMatchObject({ key: change.key, triedAt: expect.any(Number) });
    answer();
    await sending;
    expect(server.sent).toHaveLength(1);
  });
});

describe('a browser that cannot be read', () => {
  /** Refuses to open the database until the test says otherwise. */
  function breakDevice() {
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('No.', 'UnknownError');
    });
    return () => spy.mockRestore();
  }

  test('is not taken for one with nothing in it, when signing out', async () => {
    serve();
    await visit();
    await left('log', viewing);
    const mend = breakDevice();
    const { screen } = await open('/settings');

    await button(screen, 'Sign out').click();

    await expect.element(screen.getByRole('dialog')).toBeVisible();
    mend();
    expect(await queued()).toHaveLength(1);
  });

  test('is tried again on return, and what it had is sent', async () => {
    const server = serve();
    await visit();
    const change = await left('log', viewing);
    const mend = breakDevice();
    const { screen } = await open();
    await shows(screen, 'The Lamp Room');
    mend();

    returnToApp();

    await expect.poll(() => server.sent.map(({ key }) => key)).toEqual([change.key]);
    await expect.poll(queued).toEqual([]);
  });

  test('has the change that was sent marked as tried once it answers, and no other', async () => {
    const server = serve();
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    // Of another tab, which this page has not heard of.
    const unseen = await left('log', viewing);
    const mend = breakDevice();
    server.write = () => {
      throw new TypeError('Failed to fetch');
    };
    const sent = changeOf('log', lamp, viewing);
    expect(await submit(queryClient, [sent])).toEqual({ state: 'waiting' });
    expect(server.sent.map(({ key }) => key)).toEqual([sent.key]);
    mend();

    expect(await readHeld()).toBe(true);

    expect(await queued()).toMatchObject([
      { id: unseen.id, triedAt: null },
      { id: sent.id, triedAt: expect.any(Number) },
    ]);
    // The server may have it, so it is not enough to let go of it here.
    server.write = () => undefined;
    await undo(queryClient, sent.id);
    expect(server.sent.map(({ request }) => request)).toContain('POST /api/changes/undo');
    expect(await queued()).toEqual([]);
  });

  test('has what was undone meanwhile undone at the server, if another tab had sent it', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const change = await left('log', viewing);
    await readHeld();
    const mend = breakDevice();
    expect(await undo(queryClient, change.id)).toEqual({ state: 'done', replies: [] });
    mend();
    await amend<Held>('changes', HELD, (all) => ({
      ...(all as Held),
      queue: (all as Held).queue.map((each) => ({ ...each, triedAt: Date.now() })),
    }));
    server.write = () => undefined;

    returnToApp();

    await expect
      .poll(() => server.sent.map(({ request }) => request))
      .toEqual(['POST /api/viewings', 'POST /api/changes/undo']);
    await expect.poll(queued).toEqual([]);
  });

  /** Another tab, which could reach the device, sent the first change there at `triedAt`. */
  const sentByAnother = (triedAt: number) =>
    amend<Held>('changes', HELD, (all) => ({
      ...(all as Held),
      queue: (all as Held).queue.map((each, at) => (at === 0 ? { ...each, triedAt } : each)),
    }));

  test('does not have what another tab sent taken for unsent, once this one was turned away', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    await left('log', viewing);
    await readHeld();
    const mend = breakDevice();
    server.write = () => refusal('too_many_attempts', 429);
    await flush(queryClient);
    expect(server.sent).toHaveLength(1);
    mend();
    const triedAt = Date.now() - 5000;
    await sentByAnother(triedAt);

    await readHeld();

    expect(await queued()).toMatchObject([{ triedAt }]);
  });

  test('has what was put right meanwhile keep its key, if another tab had sent it', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const change = await left('log', viewing);
    await readHeld();
    const mend = breakDevice();
    server.isDown = true;
    const put = { viewings: [{ titleId: id(1), rating: 8 }] };
    const isDone = await correct(
      queryClient,
      change.id,
      (each) => ({ ...each, body: put }) as typeof each,
    );
    expect(isDone).toBe(true);
    mend();
    await sentByAnother(Date.now());

    await readHeld();

    // By a new key the server would do both. By the same one it does one, and says so.
    expect(await queued()).toMatchObject([{ key: change.key, body: put }]);
  });

  test('has what was queued meanwhile go to its own library, though the sign-in has ended', async () => {
    const server = serve();
    await visit();
    Object.assign(server, { passkey: 'laptop', passkeys: ['phone', 'laptop'] });
    const { queryClient } = await open();
    await expect.poll(async () => (await held())?.owner?.passkeyId).toBe('laptop');
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const mend = breakDevice();
    server.isDown = true;
    const change = changeOf('log', lamp, viewing);
    expect(await submit(queryClient, [change])).toEqual({ state: 'waiting' });
    mend();
    // Noted by another tab.
    await amend<Held>('changes', HELD, (all) => {
      const { owner } = all as Held;
      return { ...(all as Held), owner: owner && { ...owner, hasEnded: true } };
    });

    await readHeld();

    expect(await queued()).toMatchObject([{ id: change.id, library: 'phone' }]);
  });

  test('has nothing undone at the server that is for another library', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const change = await left('log', viewing, { library: 'other', triedAt: Date.now() });
    await readHeld();
    const mend = breakDevice();
    expect(await undo(queryClient, change.id)).toEqual({ state: 'done', replies: [] });
    mend();

    await readHeld();

    expect(await queued()).toEqual([]);
    expect(server.sent).toEqual([]);
  });

  test('does not queue afterwards what a form was told is not', async () => {
    serve();
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const mend = breakDevice();
    await noteEnded();
    const change = changeOf('log', lamp, viewing);
    expect(await submit(queryClient, [change], 'phone')).toMatchObject({ state: 'refused' });
    mend();
    // Signed in again by another tab.
    await amend<Held>('changes', HELD, (all) => {
      const { owner } = all as Held;
      return { ...(all as Held), owner: owner && { ...owner, sessionId: 'later' } };
    });

    await readHeld();

    expect(await queued()).toEqual([]);
  });

  test('does not bring back what was removed meanwhile', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    await visit();
    const { screen, queryClient } = await open();
    const change = await left('log', viewing);
    returnToApp();
    await shows(screen, '1 change is waiting to be sent.');
    server.sent.length = 0;
    const mend = breakDevice();
    server.write = () => undefined;
    await undo(queryClient, change.id);
    mend();
    await cleanup();

    await open();
    returnToApp();

    await expect.poll(queued).toEqual([]);
    // Sent before, so it was asked about and undone, and is not done again.
    expect(
      server.sent.filter(({ request }) => request === 'POST /api/viewings').length,
    ).toBeLessThan(2);
  });
});

test.for([
  ['an empty answer', () => Response.json({})],
  ['a page of JSON', () => Response.json({ message: 'try later' }, { status: 503 })],
  ['a gateway', () => Response.json({ error: 'bad gateway' }, { status: 502 })],
  ['an answer that is not whole', () => Response.json({ items: [{ outcome: 'saved' }] })],
] as const)('%s is not the server’s, and the change waits', async ([, answer]) => {
  const server = serve({ write: answer });
  const change = await left('log', viewing);
  await open();
  await expect.poll(() => server.sent).not.toHaveLength(0);
  await turns(20);

  expect(await queued()).toMatchObject([{ id: change.id, refusal: null }]);
});

test('nothing is queued once signed out, as by a form that was still at work', async () => {
  serve();
  const { screen, queryClient } = await open();
  await shows(screen, 'The Lamp Room');
  const change = changeOf('log', lamp, viewing);
  await leaveSession(queryClient);

  const answer = await submit(queryClient, [change]);

  expect(answer.state).toBe('refused');
  expect(await queued()).toEqual([]);
});

test('a change of a kind that this build does not know blocks nothing', async () => {
  const server = serve();
  await left('log', viewing, { kind: 'rename' as never });
  const known = await left('log', viewing);

  await open();

  await expect.poll(() => server.sent.map(({ key }) => key)).toEqual([known.key]);
});

test('one hung answer about who is signed in does not stop the sending for good', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  const answer = globalThis.fetch;
  let isHung = true;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
    isHung && path === '/api/sessions'
      ? new Promise((_, reject) => init?.signal?.addEventListener('abort', reject))
      : answer(path, init),
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  const { screen } = await open();
  await shows(screen, 'The Lamp Room');
  isHung = false;
  await vi.advanceTimersByTimeAsync(40_000);

  returnToApp();

  await expect.poll(() => server.sent).toHaveLength(1);
});

test('a lock that another tab never lets go of is not waited for without end', async () => {
  const server = serve();
  const { promise, resolve } = Promise.withResolvers<void>();
  void navigator.locks.request('counterfoil-changes', () => promise);
  onTestFinished(() => resolve());
  await left('log', viewing);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  await open();
  await expect.poll(async () => (await navigator.locks.query()).pending?.length).toBeGreaterThan(0);

  await vi.advanceTimersByTimeAsync(40_000);

  await expect.poll(() => server.sent).toHaveLength(1);
});

test('a connection that came back unannounced is noticed on return', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  const { screen } = await open();
  await shows(screen, 'The Lamp Room');
  await expect.poll(queued).toEqual([]);
  onlineManager.setOnline(false);
  await left('log', viewing);

  returnToApp();

  await expect.poll(() => server.sent).toHaveLength(2);
});

test('what was saved stays on the page if the connection drops right after it', async () => {
  const server = serve();
  const { screen } = await open(`/titles/${id(1)}`);
  await expect.element(button(screen, 'Log a viewing')).toBeVisible();
  const made = { ...entry(1, '').viewings[0], id: id(300), rating: 4, createdAt: at };
  server.write = () => {
    server.isDown = true;
    const { stub } = entry(1, 'The Lamp Room', 4);
    const records = [
      { entity: 'viewing', record: made },
      { entity: 'stub', record: stub },
    ];
    const reply = { ok: true, outcome: 'saved', notSaved: [], wasUndone: false, writeId: id(900) };
    return Response.json({ items: [{ ...reply, records }] });
  };

  await button(screen, 'Log a viewing').click();
  await screen.getByRole('dialog').getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();

  await expect.element(screen.getByText('Rated 4 out of 10')).toBeVisible();
  await expect.poll(queued).toEqual([]);
});

test('a write has the library read again once, and not again by the page’s own message', async () => {
  const server = serve();
  const { screen, queryClient } = await open();
  await shows(screen, 'The Lamp Room');
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  const answer = globalThis.fetch;
  const read: string[] = [];
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
    if (path === '/api/stubs/search') read.push(path);
    return answer(path, init);
  });

  await submit(queryClient, [changeOf('log', lamp, viewing)]);
  await turns(30);

  expect(server.sent).toHaveLength(1);
  expect(read).toHaveLength(1);
});

test('a film logged offline is watched on the list, and one typed offline is in it', async () => {
  const wanted = entry(1, 'The Lamp Room');
  wanted.stub.status = 'want';
  const server = serve({ entries: [wanted] });
  await visit();
  await left('log', { viewings: [{ titleId: id(1), rating: 8 }] });
  const title = await left(
    'add',
    { kind: 'film', name: 'Tide Table' },
    {},
    { ...lamp, name: 'Tide Table' },
  );
  await left('log', { viewings: [{ titleId: title.id }] }, {}, title.about as never);
  server.isDown = true;

  const { screen } = await open();

  await expect.element(screen.getByRole('link', { name: 'Tide Table' })).toBeVisible();
  await expect
    .poll(() => screen.getByText('Watched, change not sent yet').elements().length)
    .toBe(2);
  await expect.element(screen.getByText('2 titles', { exact: true }).first()).toBeInTheDocument();
});

describe('how long things may take', () => {
  test('a request without an answer is given up after thirty seconds, and sent on the next return', async () => {
    const server = serve();
    const first = await left('log', viewing);
    const answer = globalThis.fetch;
    let isHung = true;
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
      isHung && new Headers(init?.headers).get('Idempotency-Key')
        ? new Promise((_, reject) => init?.signal?.addEventListener('abort', reject))
        : answer(path, init),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    await open();
    await expect.poll(async () => (await queued())[0]?.triedAt).toBeTruthy();
    expect(server.sent).toEqual([]);

    isHung = false;
    await vi.advanceTimersByTimeAsync(31_000);
    returnToApp();

    await expect.poll(() => server.sent.map(({ key }) => key)).toEqual([first.key]);
  });

  test('a form waits eight seconds for its answer, and no longer', async () => {
    const server = serve();
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    holdBack(server);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let state = '';

    const sending = submit(queryClient, [changeOf('log', lamp, viewing)]).then((answer) => {
      state = answer.state;
    });
    await vi.waitFor(() => expect(server.sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(7000);
    expect(state).toBe('');
    await vi.advanceTimersByTimeAsync(1500);

    await sending;
    expect(state).toBe('waiting');
  });

  test('the first try is what the thirty days are counted from', async () => {
    const server = serve({ write: () => refusal('internal', 500) });
    const triedAt = Date.now() - 1000 * 60 * 60;
    await left('log', viewing, { triedAt });
    await open();
    await expect.poll(() => server.sent).toHaveLength(1);

    expect((await queued())[0]?.triedAt).toBe(triedAt);
  });

  test.for(['not_signed_in', 'too_many_attempts'])(
    'what was turned away with %s is as if it was never sent',
    async (code) => {
      const status = code === 'not_signed_in' ? 401 : 429;
      const server = serve({ write: () => refusal(code, status) });
      await left('log', viewing);
      await open();
      await expect.poll(() => server.sent).toHaveLength(1);

      await expect.poll(async () => (await queued())[0]?.triedAt).toBeNull();
    },
  );
});

describe('another tab', () => {
  const marked = (all: Held): Held => ({
    ...all,
    queue: all.queue.map((each) => ({ ...each, triedAt: Date.now() })),
  });

  test('that sent something has this one read the library again', async () => {
    const server = serve();
    const { screen } = await open();
    await shows(screen, 'The Lamp Room');
    server.entries = [entry(1, 'The Lamp Room'), entry(2, 'Silt')];

    hearFromTab(true);

    await shows(screen, 'Silt');
  });

  test('that just sent a change has its undo follow it', async () => {
    const server = serve();
    const { queryClient } = await open();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    const change = await left('log', viewing);
    // Marked by the other tab, which this one was not told of.
    await amend<Held>('changes', HELD, (all) => marked(all as Held));

    await undo(queryClient, change.id);

    expect(server.sent.map(({ request }) => request)).toEqual([
      'POST /api/viewings',
      'POST /api/changes/undo',
    ]);
  });
});

test('coming into view sends what waits, where no other event says so', async () => {
  const server = serve();
  const { screen } = await open();
  await shows(screen, 'The Lamp Room');
  await left('log', viewing);

  document.dispatchEvent(new Event('visibilitychange'));

  await expect.poll(() => server.sent).toHaveLength(1);
});

test('a page that was opened on a title being added becomes that title’s once it is', async () => {
  const server = serve();
  server.isDown = false;
  const { queryClient, history } = await open();
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  const answer = holdBack(server);
  server.entries = [entry(1, 'The Lamp Room'), entry(50, 'Tide Table')];
  const title = changeOf('add', { ...lamp, name: 'Tide Table' }, { kind: 'film', name: 'Tide' });
  const sending = submit(queryClient, [title]);
  await expect.poll(() => server.sent).toHaveLength(1);
  history.push(`/titles/${title.id}`);

  answer();
  await sending;

  // Its own page, with a viewing that only the library knows of.
  await expect.element(page.getByRole('heading', { name: 'Tide Table', level: 1 })).toBeVisible();
  await expect.element(page.getByText('Rated 6 out of 10')).toBeVisible();
});

test('a title added before the app was closed is named by those that came after it', async () => {
  const server = serve();
  await visit();
  const title = await left('add', { kind: 'film', name: 'Tide Table' });
  await open();
  await expect.poll(queued).toEqual([]);
  await cleanup();

  // As a form would that was still open in another tab.
  await left(
    'log',
    { viewings: [{ titleId: title.id }] },
    {},
    { ...lamp, titleId: title.id as never },
  );
  const made = (await held())?.made;

  expect(made?.[0]?.[0]).toBe(title.id);
  expect(server.sent).toHaveLength(1);
});

test('up next leaves out what was logged offline, and has what was wanted', async () => {
  const wanted = entry(1, 'The Lamp Room');
  wanted.stub.status = 'want';
  const server = serve({ entries: [wanted] });
  await visit();
  const { screen: first } = await open('/up-next');
  await expect.element(first.getByRole('link', { name: 'The Lamp Room' }).first()).toBeVisible();
  await expect.poll(async () => JSON.stringify(await readAll('library'))).toContain('"want"');
  await cleanup();
  await left('log', viewing);
  const title = await left('add', { kind: 'film', name: 'Tide' }, {}, { ...lamp, name: 'Tide' });
  const stubs = [{ titleId: title.id, status: 'want' as const, seen: null }];
  await left('want', { stubs }, {}, title.about as never);
  server.isDown = true;

  const { screen } = await open('/up-next');

  await expect.element(screen.getByRole('link', { name: 'Tide' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'The Lamp Room' }).elements()).toEqual([]);
});

test('a corrected rating is the same on the list as on the title that was opened', async () => {
  const rated = entry(1, 'The Lamp Room');
  Object.assign(rated.stub, { rating: 6 });
  const server = serve({ entries: [rated] });
  const { screen: first } = await open(`/titles/${id(1)}`);
  await expect.element(first.getByRole('region', { name: 'Viewings' })).toBeVisible();
  await expect.poll(async () => JSON.stringify(await readAll('library'))).toContain('viewings');
  await cleanup();
  await visit();
  await left('edit', edit);
  server.isDown = true;

  const { screen } = await open();

  await expect.element(screen.getByText('Watched, change not sent yet')).toBeVisible();
  await expect.element(screen.getByText('Rated 9 out of 10')).toBeInTheDocument();
});
