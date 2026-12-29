import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { fetchWithSession, holdingAnswers, onSessionEnded, stopHolding } from './session.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A check of the session that answers when the test says. */
function check() {
  let say: (yes: boolean) => void = () => {};
  let fail: () => void = () => {};
  const asked = new Promise<boolean>((resolve, reject) => {
    say = resolve;
    fail = () => reject(new TypeError('Failed to fetch'));
  });
  holdingAnswers(asked).catch(() => {});
  return { say, fail };
}

/** What has become of a request, so far. */
function follow(request: Promise<Response>) {
  const seen: string[] = [];
  request.then(
    ({ status }) => seen.push(`answered ${status}`),
    (error: Error) => seen.push(`failed: ${error.name}`),
  );
  return seen;
}

/** Long enough for whatever is not held to have happened. */
const aWhile = async () => {
  for (let turn = 0; turn < 3; turn += 1) await new Promise((done) => setTimeout(done));
};

test('an answer waits until the check says yes', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}'));
  const { say } = check();

  const seen = follow(fetchWithSession('/api/stubs/search'));
  await aWhile();
  expect(seen).toEqual([]);
  say(true);

  await expect.poll(() => seen).toEqual(['answered 200']);
});

test.for(['says no', 'gets no answer'] as const)(
  'an answer is never given if the check %s, and ends no session',
  async (outcome) => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
    const ended = vi.fn();
    onTestFinished(onSessionEnded(ended));
    const { say, fail } = check();
    const seen = follow(fetchWithSession('/api/stubs/search'));

    if (outcome === 'says no') say(false);
    else fail();
    await aWhile();

    expect(seen).toEqual([]);
    expect(ended).not.toHaveBeenCalled();
  },
);

test('a failure of the request itself waits for the check too', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const { say } = check();

  const seen = follow(fetchWithSession('/api/stubs/search'));
  await aWhile();
  expect(seen).toEqual([]);
  say(true);

  await expect.poll(() => seen).toEqual(['failed: TypeError']);
});

test('a request can be given up while its answer is held', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}'));
  const { say } = check();
  const leaving = new AbortController();
  const seen = follow(fetchWithSession('/api/stubs/search', { signal: leaving.signal }));
  await aWhile();

  leaving.abort();

  await expect.poll(() => seen).toEqual(['failed: AbortError']);
  say(true);
});

test('once the check has answered, nothing is held', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}'));
  const { say } = check();
  say(false);
  await aWhile();

  await expect(fetchWithSession('/api/auth/sign-in/options')).resolves.toMatchObject({
    status: 200,
  });
});

test('after a check is given up, new requests are not held for it, and old ones are never given', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
  const ended = vi.fn();
  onTestFinished(onSessionEnded(ended));
  const { say } = check();
  const before = follow(fetchWithSession('/api/stubs/search'));

  stopHolding();

  await expect(fetchWithSession('/api/auth/sign-in/options')).resolves.toMatchObject({
    status: 401,
  });
  ended.mockClear();
  // A late yes, which must not let an old refusal end a session that has begun since.
  say(true);
  await aWhile();
  expect(before).toEqual([]);
  expect(ended).not.toHaveBeenCalled();
});

// Or a refusal of an ended session would be met while the session is not yet known to be in, and
// go unheard.
test('an answer is let in only after whoever asked has dealt with the yes', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}'));
  const order: string[] = [];
  let say: (yes: boolean) => void = () => {};
  const asked = holdingAnswers(
    new Promise<boolean>((resolve) => {
      say = resolve;
    }),
  );
  const request = fetchWithSession('/api/stubs/search').then(() => order.push('answered'));
  // As a query takes its answer: not at once, but before anything else happens.
  const known = (async () => {
    await asked;
    for (let step = 0; step < 20; step += 1) await null;
    order.push('known');
  })();

  say(true);
  await Promise.all([request, known]);

  expect(order).toEqual(['known', 'answered']);
});
