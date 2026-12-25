import type { CatalogueCache } from '#application/ports/catalogue-cache.ts';

/** What is used of a Workers `Cache`. */
export type ResponseCache = {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
};

/**
 * The Workers Cache API, which is free and held in each data centre apart. What it does
 * where the app is served is described in docs/data-sources.md.
 */
export function createEdgeCache(
  /** Opened at each use, because a Worker may not do so as it starts. */
  open: () => Promise<ResponseCache>,
  /** The app's own origin, under which the entries are named. Nothing is served there. */
  origin: string,
): CatalogueCache {
  const address = (key: string) => new URL(`/catalogue-cache/${key}`, origin).href;
  return {
    async read(key) {
      const cache = await open();
      const kept = await cache.match(address(key));
      return kept?.json();
    },
    async write(key, value, seconds) {
      const cache = await open();
      await cache.put(
        address(key),
        new Response(JSON.stringify(value), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': `max-age=${seconds}`,
          },
        }),
      );
    },
  };
}
