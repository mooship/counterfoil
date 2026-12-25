import { expect, test } from 'vitest';
import type { LibraryPorts } from './routes.ts';
import { libraryRoutes } from './routes.ts';

// Nothing is read before the address is refused, so no port is needed.
const routes = libraryRoutes({} as LibraryPorts);

const readable = [...new Set(routes.routes.filter(({ method }) => method === 'GET'))];

test('there are addresses to try', () => {
  expect(readable.length).toBeGreaterThan(0);
});

/**
 * Addresses reach analytics and other records, so none may hold what was searched for or
 * the name of a title. Every route that reads an address refuses words in it.
 */
test.for([...new Set(readable.map(({ path }) => path))])(
  '%s takes no words in its address',
  async (path) => {
    const address = path.replace(/:\w+/g, 'x');

    for (const query of ['text=Silt', 'q=Silt', 'name=Silt', 'after=Silt']) {
      const response = await routes.request(`${address}?${query}`);
      expect(response.status, query).toBe(400);
    }
  },
);

test.for(['/stubs/search', '/catalogue/search'])('%s is not asked in an address', async (path) => {
  const response = await routes.request(`${path}?text=Silt`);

  expect(response.status).toBe(404);
});
