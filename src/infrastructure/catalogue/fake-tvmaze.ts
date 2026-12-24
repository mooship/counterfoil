/**
 * For tests. Answers as TVmaze's search and show endpoints do, from invented shows,
 * each with whatever fields the test gives it.
 */
export type FakeShow = { id: number; name: string } & Record<string, unknown>;

export function createFakeTvmaze(
  shows: readonly FakeShow[],
  seasons: Readonly<Record<number, readonly object[]>> = {},
) {
  const requests: { url: URL; headers: unknown }[] = [];
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  async function fetch(address: string, init: RequestInit): Promise<Response> {
    const url = new URL(address);
    requests.push({ url, headers: init.headers });
    if (url.pathname === '/search/shows') {
      const words = (url.searchParams.get('q') ?? '').toLowerCase();
      const found = shows.filter(({ name }) => name.toLowerCase().includes(words));
      return answer(found.map((show) => ({ score: 1, show })));
    }
    const show = shows.find(({ id }) => url.pathname === `/shows/${id}`);
    if (!show) return answer({ status: 404 }, 404);
    const embedded = url.searchParams.get('embed') === 'seasons';
    return answer({ ...show, ...(embedded && { _embedded: { seasons: seasons[show.id] ?? [] } }) });
  }

  return { fetch, requests };
}
