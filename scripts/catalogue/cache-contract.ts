import { describe, expect, test } from 'vitest';
import type { CatalogueCache } from '#application/ports/catalogue-cache.ts';

/** What every `CatalogueCache` does, short of letting time pass. */
export function catalogueCacheContract(setUp: () => CatalogueCache): void {
  describe('a catalogue cache', () => {
    test('has nothing under a key that was never written', async () => {
      expect(await setUp().read('unwritten')).toBeUndefined();
    });

    test('gives back what was written under a key, and under no other', async () => {
      const cache = setUp();
      const value = [{ name: 'Lighthouse Lane', year: null }];

      await cache.write('one', value, 60);
      await cache.write('two', [], 60);

      expect(await cache.read('one')).toEqual(value);
      expect(await cache.read('two')).toEqual([]);
      expect(await cache.read('three')).toBeUndefined();
    });
  });
}
