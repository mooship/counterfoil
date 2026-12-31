import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { createFakeClock } from './fake-clock.ts';
import { type CatalogueTrouble, createJsonFetcher } from './fetch-json.ts';

const schema = z.object({ answer: z.number() });
const url = new URL('https://catalogue.example/api?q=1');
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response('no', { status: code, headers });

type Answer = Response | ((signal: AbortSignal) => Promise<Response>);

function setUp(...answers: Answer[]) {
  const fake = createFakeClock(Date.parse('2030-01-01T00:00:00Z'));
  const requests: { url: string; init: RequestInit }[] = [];
  const logged: CatalogueTrouble[] = [];
  const fetcher = createJsonFetcher({
    log: (trouble) => logged.push(trouble),
    provider: 'wikidata',
    hosts: ['catalogue.example'],
    userAgent: 'Invented/1.0',
    maxBytes: 100,
    clock: fake.clock,
    async fetch(input, init = {}) {
      requests.push({ url: String(input), init });
      const answer = answers.shift() ?? status(500);
      return typeof answer === 'function' ? answer(init.signal as AbortSignal) : answer;
    },
  });
  const controller = new AbortController();
  const ask = (budget = 8000, target = url) =>
    fetcher(target, schema, { signal: controller.signal, deadline: fake.clock.now() + budget });
  return { ...fake, requests, logged, ask, controller };
}

const failure = (reason: string) => ({ provider: 'wikidata', reason });

/** Never answers, and gives up when its signal does, as `fetch` would. */
const hang = (then: () => void) => (signal: AbortSignal) =>
  new Promise<Response>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    then();
  });

describe('a request', () => {
  test('gives the validated answer and nothing else in it', async () => {
    const { ask, requests } = setUp(json({ answer: 4, more: 'ignored' }));

    expect(await ask()).toEqual({ answer: 4 });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(url.href);
    expect(requests[0]?.init.redirect).toBe('manual');
    expect(requests[0]?.init.headers).toEqual({
      'User-Agent': 'Invented/1.0',
      Accept: 'application/json',
    });
  });

  test.each([
    'http://catalogue.example/',
    'https://elsewhere.example/',
    'https://catalogue.example.elsewhere.example/',
    'https://catalogue.example:8443/',
  ])('is never sent to %s', async (address) => {
    const { ask, requests } = setUp();

    await expect(ask(8000, new URL(address))).rejects.toThrow('Not a catalogue address');
    expect(requests).toEqual([]);
  });

  test('does not follow a redirect', async () => {
    const { ask, requests } = setUp(status(302, { Location: 'https://elsewhere.example/' }));

    await expect(ask()).rejects.toMatchObject(failure('bad_response'));
    expect(requests).toHaveLength(1);
  });

  test.each([
    ['is not JSON', new Response('<html>')],
    ['has the wrong shape', json({ answer: 'four' })],
    ['is empty', new Response(null)],
    ['says it is too large', json({ answer: 4 }, { headers: { 'Content-Length': '101' } })],
    ['is too large', new Response(`{"answer":4,"more":"${'x'.repeat(100)}"}`)],
    ['is a client error', status(404)],
  ])('fails if the answer %s', async (_case, response) => {
    const { ask } = setUp(response, response.clone());

    await expect(ask()).rejects.toMatchObject(failure('bad_response'));
  });

  test('stops reading once the answer is too large', async () => {
    let sent = 0;
    let isCancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(40));
      },
      cancel() {
        isCancelled = true;
      },
    });
    const { ask } = setUp(new Response(endless));

    await expect(ask()).rejects.toMatchObject(failure('bad_response'));
    expect(isCancelled).toBe(true);
    expect(sent).toBeLessThan(10);
  });

  test('fails if the network does', async () => {
    const { ask } = setUp(() => Promise.reject(new TypeError('fetch failed')));

    await expect(ask()).rejects.toMatchObject(failure('unavailable'));
  });
});

describe('time', () => {
  test('runs out for an answer that does not come', async () => {
    const fixture = setUp(hang(() => fixture.expire()));

    await expect(fixture.ask()).rejects.toMatchObject(failure('timed_out'));
    expect(fixture.timeouts.map(({ after }) => after)).toEqual([5000]);
  });

  test('runs out for a body that does not end', async () => {
    const fixture = setUp(
      new Response(new ReadableStream({ pull: () => fixture.expire() }, { highWaterMark: 0 })),
    );

    await expect(fixture.ask()).rejects.toMatchObject(failure('timed_out'));
  });

  test('allows an attempt no more than what is left', async () => {
    const { ask, timeouts } = setUp(json({ answer: 4 }));

    await ask(1200);

    expect(timeouts.map(({ after }) => after)).toEqual([1200]);
  });

  test('that has passed sends nothing', async () => {
    const { ask, requests } = setUp(json({ answer: 4 }));

    await expect(ask(0)).rejects.toMatchObject(failure('timed_out'));
    expect(requests).toEqual([]);
  });

  test('does not hide that the caller gave up', async () => {
    const reason = new Error('No longer wanted');
    const fixture = setUp(hang(() => fixture.controller.abort(reason)));

    await expect(fixture.ask()).rejects.toBe(reason);
  });
});

describe('backoff', () => {
  test.each([
    ['as many seconds as Retry-After says', '2', 2000],
    ['until the date Retry-After says', 'Tue, 01 Jan 2030 00:00:03 GMT', 3000],
    ['a second if Retry-After cannot be read', 'soon', 1000],
    ['a second for a fraction, which is no number of seconds', '1.5', 1000],
    ['a second for a date that is not as HTTP writes it', '2030-01-01T00:00:03Z', 1000],
  ])('waits %s', async (_case, retryAfter, wait) => {
    const { ask, slept } = setUp(status(429, { 'Retry-After': retryAfter }), json({ answer: 4 }));

    expect(await ask()).toEqual({ answer: 4 });
    expect(slept).toEqual([wait]);
  });

  test('waits longer each time, and gives up after three attempts', async () => {
    const { ask, slept, requests } = setUp(status(503), status(502), status(504), status(503));

    await expect(ask()).rejects.toMatchObject(failure('unavailable'));
    expect(slept).toEqual([1000, 2000]);
    expect(requests).toHaveLength(3);
  });

  test('gives up at once if the wait would outlast the time allowed', async () => {
    const { ask, slept, requests } = setUp(status(429, { 'Retry-After': '3600' }));

    await expect(ask()).rejects.toMatchObject(failure('rate_limited'));
    expect(slept).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  test('counts time already spent', async () => {
    const fixture = setUp(async () => {
      fixture.pass(7500);
      return status(429, { 'Retry-After': '1' });
    });

    await expect(fixture.ask()).rejects.toMatchObject(failure('rate_limited'));
    expect(fixture.slept).toEqual([]);
  });
});

describe('an answer that cannot be used', () => {
  const secret = 'https://catalogue.example/api?q=1';

  test.each([
    ['is cut short', () => new Response('{"answer":'), 'not_json'],
    ['is a page for people', () => new Response('<html>'), 'not_json'],
    ['has another shape', () => json({ error: { code: 'internal' } }), 'wrong_shape'],
  ])('is asked for once more if it %s', async (_case, bad, kind) => {
    const recovered = setUp(bad(), json({ answer: 4 }));
    expect(await recovered.ask()).toEqual({ answer: 4 });
    expect(recovered.slept).toEqual([1000]);
    expect(recovered.logged).toEqual([{ catalogue: 'wikidata', status: 200, trouble: kind }]);

    const lasting = setUp(bad(), bad(), json({ answer: 4 }));
    await expect(lasting.ask()).rejects.toMatchObject(failure('bad_response'));
    expect(lasting.requests).toHaveLength(2);
    expect(lasting.logged).toHaveLength(2);
  });

  test('is not asked for again if there is no time left to wait', async () => {
    const { ask, requests } = setUp(new Response('<html>'), json({ answer: 4 }));

    await expect(ask(1000)).rejects.toMatchObject(failure('bad_response'));
    expect(requests).toHaveLength(1);
  });

  test.each([
    ['refused', 403, () => status(403)],
    ['refused', 400, () => status(400)],
    ['too_large', 200, () => new Response('x'.repeat(101))],
  ])('is not asked for again if it was %s with %i', async (trouble, code, bad) => {
    const { ask, requests, logged } = setUp(bad(), json({ answer: 4 }));

    await expect(ask()).rejects.toMatchObject(failure('bad_response'));
    expect(requests).toHaveLength(1);
    expect(logged).toEqual([{ catalogue: 'wikidata', status: code, trouble }]);
  });

  test.each([
    [401, true],
    [403, true],
    [400, false],
  ])('says whether %i blocks the client', async (code, isBlocked) => {
    const { ask } = setUp(status(code));

    await expect(ask()).rejects.toMatchObject({ reason: 'bad_response', isBlocked });
  });

  test.each(['ratelimited', 'maxlag', 'other, ratelimited'])(
    'is a limit if a success says %s in its header, and waits as long as it is told',
    async (code) => {
      const headers = { 'MediaWiki-API-Error': code, 'Retry-After': '5' };
      const { ask, slept, logged } = setUp(
        json({ error: { code } }, { headers }),
        status(429),
        status(429),
      );

      await expect(ask()).rejects.toMatchObject(failure('rate_limited'));
      expect(slept[0]).toBe(5000);
      expect(logged).toMatchObject([
        { status: 200, trouble: 'limited' },
        { status: 429, trouble: 'limited' },
        { status: 429, trouble: 'limited' },
      ]);
    },
  );

  test('is logged with nothing of the question, the address or the answer', async () => {
    const { ask, logged } = setUp(
      new Response(`<html>${secret}`),
      () => Promise.reject(new TypeError(`fetch failed: ${secret}`)),
      json({ answer: 4 }),
    );

    await expect(ask()).rejects.toMatchObject(failure('unavailable'));
    expect(logged).toEqual([
      { catalogue: 'wikidata', status: 200, trouble: 'not_json' },
      { catalogue: 'wikidata', status: null, trouble: 'unavailable' },
    ]);
  });
});
