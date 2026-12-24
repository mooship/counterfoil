import type { CatalogueCache } from '../ports/catalogue-cache.ts';

/** For tests, with time told by `now`, in milliseconds. */
export function createInMemoryCatalogueCache(now: () => number): CatalogueCache {
  const entries = new Map<string, { text: string; until: number }>();
  return {
    async read(key) {
      const entry = entries.get(key);
      return entry && now() < entry.until ? JSON.parse(entry.text) : undefined;
    },
    async write(key, value, seconds) {
      entries.set(key, { text: JSON.stringify(value), until: now() + seconds * 1000 });
    },
  };
}
