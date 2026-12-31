import { afterEach, expect, test, vi } from 'vitest';
import { send } from './requests.ts';

// As where the file of the app's words for refusals cannot be fetched.
vi.mock('../server/refusals.ts', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

afterEach(() => vi.unstubAllGlobals());

test('without the words for refusals, a refusal is told in the words of the server', async () => {
  const error = { code: 'wrong_origin', message: 'As the server says it.' };
  vi.stubGlobal('fetch', async () => Response.json({ error }, { status: 403 }));

  await expect(send('POST', '/api/sign-out')).rejects.toMatchObject({ failure: error });
});
