import { describe, expect, test } from 'vitest';
import { createFakeClock } from './fake-clock.ts';
import { createImageSource } from './image-source.ts';

const address = 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg';
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const webp = new TextEncoder().encode('RIFF0000WEBPVP8 ');
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
const MEBIBYTE = 1024 * 1024;

const answer = (body: BodyInit, type: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'Content-Type': type, ...headers } });

type Answer = Response | ((signal: AbortSignal) => Promise<Response>);

function setUp(...answers: Answer[]) {
  const fake = createFakeClock();
  const requests: { url: string; init: RequestInit }[] = [];
  const stored = new Map<string, Response>();
  const source = createImageSource({
    clock: fake.clock,
    contactUrl: 'https://owner.example/contact',
    origin: 'https://stubs.example',
    openCache: async () => ({
      async match(url: string) {
        return stored.get(url)?.clone();
      },
      async put(url: string, response: Response) {
        stored.set(url, response);
      },
    }),
    async fetch(url, init) {
      requests.push({ url, init });
      const next = answers.shift() ?? new Response(null, { status: 500 });
      return typeof next === 'function' ? next(init.signal as AbortSignal) : next;
    },
  });
  const controller = new AbortController();
  const read = (from = address) => source.read(from, controller.signal);
  return { ...fake, read, requests, stored, controller };
}

const refused = (reason: string) => ({ ok: false, reason });

/** Sends `chunks` and then nothing more, and never ends. */
function stalled(chunks: readonly Uint8Array[], then: () => void) {
  const left = [...chunks];
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = left.shift();
      if (chunk) return controller.enqueue(chunk);
      then();
      return new Promise(() => {});
    },
  });
}

describe('an image', () => {
  test.each([
    ['image/jpeg', jpeg],
    ['image/png', png],
    ['image/webp', webp],
  ])('of type %s is read whole', async (type, bytes) => {
    const { read } = setUp(answer(bytes, type));

    expect(await read()).toEqual({ ok: true, image: { type, bytes } });
  });

  test('is asked for without following redirects, and with nothing of the owner', async () => {
    const { read, requests } = setUp(answer(jpeg, 'IMAGE/JPEG; charset=binary'));

    expect(await read()).toMatchObject({ ok: true, image: { type: 'image/jpeg' } });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(address);
    expect(requests[0]?.init.redirect).toBe('manual');
    expect(requests[0]?.init.headers).toEqual({
      'User-Agent': 'Counterfoil/0.0 (https://owner.example/contact)',
      Accept: 'image/jpeg, image/png, image/webp',
    });
  });
});

describe('an address', () => {
  test.each([
    'http://static.tvmaze.com/a.jpg',
    'https://api.tvmaze.com/a.jpg',
    'https://static.tvmaze.com.evil.example/a.jpg',
    'https://static.tvmaze.com./a.jpg',
    'https://static.tvmaze.com:8443/a.jpg',
    'https://someone@static.tvmaze.com/a.jpg',
    'https://127.0.0.1/a.jpg',
    'https://[::1]/a.jpg',
    'https://10.0.0.1/a.jpg',
    'https://192.168.1.1/a.jpg',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/a.jpg',
    'data:image/png;base64,AAAA',
    'not an address',
  ])('that is not allowed is never fetched: %s', async (from) => {
    const { read, requests, stored } = setUp(answer(jpeg, 'image/jpeg'));

    expect(await read(from)).toEqual(refused('refused_address'));
    expect(requests).toEqual([]);
    expect(stored.size).toBe(0);
  });
});

describe('an answer that is refused', () => {
  test.each([
    ['https://elsewhere.example/a.jpg'],
    ['https://127.0.0.1/a.jpg'],
    ['https://static.tvmaze.com/other.jpg'],
  ])('redirects to %s', async (location) => {
    const { read, requests } = setUp(
      new Response(null, { status: 302, headers: { Location: location } }),
      answer(jpeg, 'image/jpeg'),
    );

    expect(await read()).toEqual(refused('unavailable'));
    expect(requests).toHaveLength(1);
  });

  test.each([404, 429, 500])('has status %i', async (status) => {
    const { read } = setUp(new Response('no', { status }));

    expect(await read()).toEqual(refused('unavailable'));
  });

  test.each([
    ['SVG', svg, 'image/svg+xml'],
    ['SVG said to be a PNG', svg, 'image/png'],
    ['HTML', '<!doctype html>', 'text/html'],
    ['HTML said to be a JPEG', '<!doctype html>', 'image/jpeg'],
    ['a JPEG said to be a PNG', jpeg, 'image/png'],
    ['a JPEG said to be HTML', jpeg, 'text/html'],
    ['a RIFF file that is not WebP', 'RIFF0000WAVEfmt ', 'image/webp'],
    ['a GIF', 'GIF89a', 'image/gif'],
    ['nothing', '', 'image/jpeg'],
  ])('is %s', async (_, body, type) => {
    const { read, stored } = setUp(answer(body, type));

    expect(await read()).toEqual(refused('bad_type'));
    expect(stored.size).toBe(0);
  });

  test('says no type', async () => {
    const { read } = setUp(new Response(jpeg));

    expect(await read()).toEqual(refused('bad_type'));
  });

  test('says that it is too large', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: () => {
          pulled += 1;
        },
      },
      { highWaterMark: 0 },
    );
    const { read } = setUp(answer(body, 'image/jpeg', { 'Content-Length': String(MEBIBYTE + 1) }));

    expect(await read()).toEqual(refused('too_large'));
    expect(pulled).toBe(0);
  });

  test('is too large and does not say so', async () => {
    let sent = 0;
    let isCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = new Uint8Array(64 * 1024);
        if (sent === 0) chunk.set(jpeg);
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        isCancelled = true;
      },
    });
    const { read, stored } = setUp(answer(body, 'image/jpeg'));

    expect(await read()).toEqual(refused('too_large'));
    expect(isCancelled).toBe(true);
    expect(sent).toBeLessThan(2 * MEBIBYTE);
    expect(stored.size).toBe(0);
  });

  test('is exactly at the limit, which is allowed', async () => {
    const bytes = new Uint8Array(MEBIBYTE);
    bytes.set(jpeg);
    const { read } = setUp(answer(bytes, 'image/jpeg'));

    expect(await read()).toMatchObject({ ok: true });
  });
});

describe('a provider that is slow', () => {
  test('to answer at all is given up on', async () => {
    const fake = setUp((signal) => {
      queueMicrotask(() => fake.expire());
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject()));
    });

    expect(await fake.read()).toEqual(refused('timed_out'));
    // The first is for reading the cache.
    expect(fake.timeouts.map(({ after }) => after)).toEqual([1000, 5000]);
  });

  test('to finish is given up on, under the same limit', async () => {
    const fake = setUp(async () =>
      answer(
        stalled([jpeg], () => fake.expire()),
        'image/jpeg',
      ),
    );

    expect(await fake.read()).toEqual(refused('timed_out'));
    expect(fake.stored.size).toBe(0);
  });

  test('is left as soon as whoever asked has gone', async () => {
    const fake = setUp(async () =>
      answer(
        stalled([jpeg], () => fake.controller.abort(new Error('gone'))),
        'image/jpeg',
      ),
    );

    await expect(fake.read()).rejects.toThrow('gone');
  });

  test('that fails part-way is unavailable', async () => {
    const broken = new ReadableStream({ pull: (c) => c.error(new Error('reset')) });
    const { read } = setUp(answer(broken, 'image/jpeg'));

    expect(await read()).toEqual(refused('unavailable'));
  });
});

describe('the cache', () => {
  test('keeps a good image, so that the provider is asked once', async () => {
    const { read, requests, stored } = setUp(answer(png, 'image/png'));

    const first = await read();
    const second = await read();

    expect(second).toEqual(first);
    expect(requests).toHaveLength(1);
    const [[key, kept] = []] = [...stored];
    expect(key).toMatch(/^https:\/\/stubs\.example\/image-cache\/[\da-f]{64}$/);
    expect(kept?.headers.get('Cache-Control')).toBe('max-age=2592000');
    expect(kept?.headers.get('Content-Type')).toBe('image/png');
  });

  test('keeps no failure', async () => {
    const { read, stored } = setUp(new Response('no', { status: 503 }), answer(jpeg, 'image/jpeg'));

    expect(await read()).toEqual(refused('unavailable'));
    expect(stored.size).toBe(0);
    expect(await read()).toMatchObject({ ok: true });
  });

  test('is not believed: what it gives back is checked again', async () => {
    const fake = setUp(answer(jpeg, 'image/jpeg'), answer(jpeg, 'image/jpeg'));
    await fake.read();
    for (const key of fake.stored.keys()) fake.stored.set(key, answer(svg, 'image/svg+xml'));

    expect(await fake.read()).toMatchObject({ ok: true, image: { type: 'image/jpeg' } });
    expect(fake.requests).toHaveLength(2);
  });

  test('that fails is passed over', async () => {
    const fake = createFakeClock();
    const source = createImageSource({
      clock: fake.clock,
      contactUrl: 'https://owner.example/contact',
      origin: 'https://stubs.example',
      openCache: async () => {
        throw new Error('no cache here');
      },
      fetch: async () => answer(jpeg, 'image/jpeg'),
    });

    expect(await source.read(address, new AbortController().signal)).toMatchObject({ ok: true });
  });

  test.for(['open', 'match', 'put'])(
    'that stalls at %s does not hold up the answer',
    async (slow) => {
      const fake = createFakeClock();
      const stall = (at: string) => {
        if (at !== slow) return Promise.resolve();
        queueMicrotask(() => fake.expire());
        return new Promise<never>(() => {});
      };
      const source = createImageSource({
        clock: fake.clock,
        contactUrl: 'https://owner.example/contact',
        origin: 'https://stubs.example',
        async openCache() {
          await stall('open');
          return {
            match: async () => {
              await stall('match');
              return undefined;
            },
            put: () => stall('put'),
          };
        },
        fetch: async () => answer(jpeg, 'image/jpeg'),
      });

      expect(await source.read(address, new AbortController().signal)).toMatchObject({ ok: true });
      expect(fake.timeouts.map(({ after }) => after)).toEqual([1000, 5000, 1000]);
    },
  );
});
