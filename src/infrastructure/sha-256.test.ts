import { expect, test } from 'vitest';
import { sha256 } from './sha-256.ts';

test('matches the example that the standard gives', async () => {
  expect(await sha256('abc')).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
