import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ConnectedAppStore } from '#application/ports/connected-apps.ts';
import { createOAuth } from '#infrastructure/oauth/provider.ts';
import { asForm, claudeCallback } from './app.ts';
import { createMemoryKv } from './memory-kv.ts';

/**
 * An app may give an address in place of an ID, which makes the server fetch what a
 * stranger chose. These are the library's protections that this app relies on, so
 * that an update cannot take one away unseen.
 */
const clientId = 'https://app.example/client.json';
const details = {
  client_id: clientId,
  client_name: 'Published assistant',
  redirect_uris: [claudeCallback],
  token_endpoint_auth_method: 'none',
};
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetched);
  // The library says why in the log.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetched.mockReset().mockImplementation(async () => Response.json(details));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function read(id = clientId) {
  const { readRequest } = createOAuth({
    publicOrigin: 'https://stubs.example',
    kv: createMemoryKv(() => Date.now()).kv,
    apps: {} as ConnectedAppStore,
    redirectUris: [],
    now: () => new Date(),
    hash: async (text) => text,
    answerMcp: async () => new Response(null),
  });
  return readRequest(
    asForm({
      response_type: 'code',
      client_id: id,
      redirect_uri: claudeCallback,
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
    }).toString(),
  );
}

const refused = { ok: false, redirectTo: null };

test('good details are taken', async () => {
  expect(await read()).toMatchObject({
    ok: true,
    request: { clientName: 'Published assistant', publishedBy: 'app.example' },
  });
});

test.for([
  'http://app.example/client.json',
  'https://app.example',
  'https://user@app.example/client.json',
  'https://app.example/a/../client.json',
  'file:///etc/passwd',
])('nothing is fetched from %s', async (id) => {
  expect(await read(id)).toEqual(refused);
  expect(fetched).not.toHaveBeenCalled();
});

test('a redirect is not followed', async () => {
  fetched.mockImplementation(
    async () => new Response(null, { status: 302, headers: { Location: 'http://10.0.0.1/' } }),
  );

  expect(await read()).toEqual(refused);
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(fetched.mock.lastCall?.[1]).toMatchObject({ redirect: 'manual' });
});

test('an answer without end is not read to the end', async () => {
  let sent = 0;
  const endless = new ReadableStream({
    pull(controller) {
      sent += 1024;
      controller.enqueue(new Uint8Array(1024).fill(32));
    },
  });
  fetched.mockImplementation(async () => new Response(endless));

  expect(await read()).toEqual(refused);
  expect(sent).toBeLessThan(20 * 1024);
});

test('a server that does not answer is given up after ten seconds', async () => {
  fetched.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      ),
  );
  const result = read();

  await vi.advanceTimersByTimeAsync(10_000);

  expect(await result).toEqual(refused);
});

test.for([
  ['are for another app', { client_id: 'https://app.example/other.json' }],
  ['have no name', { client_name: undefined }],
  ['do not list where to return to', { redirect_uris: ['https://app.example/callback'] }],
] as const)('details that %s are refused', async ([, wrong]) => {
  fetched.mockImplementation(async () => Response.json({ ...details, ...wrong }));

  expect(await read()).toEqual(refused);
});
