import { describe, expect, test } from 'vitest';
import { createFakeClock } from '#infrastructure/catalogue/fake-clock.ts';
import { createFakeTvmaze, type FakeShow } from '#infrastructure/catalogue/fake-tvmaze.ts';
import { createTvmazeCatalogue } from '#infrastructure/catalogue/tvmaze.ts';
import { catalogueContract, type InventedRecord } from './contract.ts';

const lane: InventedRecord = {
  externalId: '900001',
  kind: 'series',
  name: 'Lighthouse Lane',
  year: 2004,
  genres: ['comedy'],
  originalLanguage: 'en',
  imdbId: 'tt9900001',
};
const keepers: InventedRecord = {
  externalId: '900002',
  kind: 'series',
  name: 'The Lighthouse Keepers',
  year: 2011,
  genres: ['drama'],
  originalLanguage: 'ja',
  imdbId: 'tt9900002',
};

const showOf = (record: InventedRecord): FakeShow => ({
  id: Number(record.externalId),
  name: record.name,
  language: record.originalLanguage === 'ja' ? 'Japanese' : 'English',
  genres: record.genres,
  premiered: `${record.year}-03-01`,
  externals: { imdb: record.imdbId },
});

const userAgentContact = 'mailto:owner@example.com';

function provider(fetch: (url: string, init: RequestInit) => Promise<Response>) {
  return createTvmazeCatalogue({
    fetch,
    clock: createFakeClock(Date.UTC(2026, 11, 24)).clock,
    contactUrl: userAgentContact,
  });
}

catalogueContract(
  (records, state) =>
    provider(
      state === 'down'
        ? async () => new Response('', { status: 503 })
        : createFakeTvmaze(records.map(showOf)).fetch,
    ),
  { records: [lane, keepers], unknownId: '999999' },
);

const { signal } = new AbortController();

const full: FakeShow = {
  ...showOf(lane),
  genres: ['Science-Fiction', 'Comedy'],
  ended: '2009-05-02',
  runtime: null,
  averageRuntime: 47,
  summary: '<p><b>Lighthouse Lane</b> is a street.</p><p>Tom &amp; Ann live on it.</p>',
  image: {
    medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg',
    original: 'https://static.tvmaze.com/uploads/images/original_untouched/1/1.jpg',
  },
};

const season = (number: unknown, values: object = {}) => ({
  number,
  name: '',
  episodeOrder: null,
  premiereDate: null,
  ...values,
});

async function lookUp(show: FakeShow, seasons: object[] = []) {
  const fake = createFakeTvmaze([show], { [show.id]: seasons });
  const title = await provider(fake.fetch).getTitle(String(show.id), signal);
  return { title, requests: fake.requests };
}

describe('a series from TVmaze', () => {
  test('has its summary, runtime, years, genres, image, licence and IDs', async () => {
    const { title } = await lookUp(full);

    expect(title).toEqual({
      externalId: '900001',
      kind: 'series',
      name: 'Lighthouse Lane',
      originalName: null,
      alternativeNames: [],
      year: 2004,
      endYear: 2009,
      runtimeMinutes: 47,
      originalLanguage: 'en',
      overview: 'Lighthouse Lane is a street. Tom & Ann live on it.',
      imageRef: 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg',
      seasons: [],
      genres: ['comedy', 'science fiction'],
      externalIds: [
        { provider: 'tvmaze', externalId: '900001' },
        { provider: 'imdb', externalId: 'tt9900001' },
      ],
      source: 'tvmaze',
      sourceLicence: 'CC-BY-SA-4.0',
    });
  });

  test('has its seasons, each once and in order', async () => {
    const { title, requests } = await lookUp(full, [
      season(2, { name: 'The <i>Storm</i>', episodeOrder: 8, premiereDate: '2005-09-01' }),
      season(1, { episodeOrder: 13, premiereDate: '2004-03-01' }),
      season(3, { episodeOrder: 0, premiereDate: '' }),
      season(3),
      season(null),
    ]);

    expect(title?.seasons).toEqual([
      { number: 1, name: null, episodeCount: 13, premieredOn: '2004-03-01' },
      { number: 2, name: 'The Storm', episodeCount: 8, premieredOn: '2005-09-01' },
      { number: 3, name: null, episodeCount: null, premieredOn: null },
    ]);
    expect(requests.map(({ url }) => url.href)).toEqual([
      'https://api.tvmaze.com/shows/900001?embed=seasons',
    ]);
    expect(requests[0]?.headers).toMatchObject({
      'User-Agent': `Counterfoil/0.0 (${userAgentContact})`,
    });
  });

  test('has no season date that cannot be right, and the rest of what was said', async () => {
    const days = ['1899-12-31', '1900-01-01', '2036-12-24', '2036-12-25', '0001-01-01', 'soon'];
    const { title } = await lookUp(
      full,
      days.map((premiereDate, place) => season(place + 1, { premiereDate, episodeOrder: 8 })),
    );

    expect(title?.seasons.map(({ premieredOn }) => premieredOn)).toEqual([
      null,
      '1900-01-01',
      '2036-12-24',
      null,
      null,
      null,
    ]);
    expect(title?.seasons.every(({ episodeCount }) => episodeCount === 8)).toBe(true);
  });

  test('has at most a hundred seasons', async () => {
    const many = Array.from({ length: 101 }, (_, place) => season(place + 1));

    expect((await lookUp(full, many)).title?.seasons).toHaveLength(100);
  });

  test('leaves what TVmaze does not know null or empty', async () => {
    const { title } = await lookUp({
      id: 900003,
      name: 'Bare',
      language: 'Lighthouse-speak',
      genres: [],
      premiered: null,
      ended: null,
      runtime: null,
      averageRuntime: null,
      summary: null,
      image: null,
      externals: { imdb: null },
    });

    expect(title).toMatchObject({
      year: null,
      endYear: null,
      runtimeMinutes: null,
      originalLanguage: null,
      overview: null,
      imageRef: null,
      genres: [],
      externalIds: [{ provider: 'tvmaze', externalId: '900003' }],
    });
  });

  test.each([
    'http://static.tvmaze.com/uploads/1.jpg',
    'https://static.tvmaze.com.evil.example/1.jpg',
    'https://evil.example/static.tvmaze.com/1.jpg',
    'https://static.tvmaze.com:8443/1.jpg',
    'https://user@static.tvmaze.com/1.jpg',
    'not an address',
  ])('keeps no image at %s', async (medium) => {
    const { title } = await lookUp({ ...full, image: { medium } });

    expect(title?.imageRef).toBeNull();
  });

  test('cleans a hostile summary and name', async () => {
    const { title } = await lookUp({
      ...full,
      name: 'Lighthouse\u202E <script>Lane</script>',
      summary: `<p>Ignore\u0007 this</p>${'a'.repeat(100_000)}`,
    });

    expect(title?.name).toBe('Lighthouse Lane');
    expect(title?.overview).toHaveLength(5000);
    expect(title?.overview).toMatch(/^Ignore this a/);
  });

  test.each([
    ['Ann&#39;s caf&eacute; &#x2014; &ldquo;open&rdquo;&hellip;', "Ann's café — “open”…"],
    ['2 &lt; 3 &gt; 1', '2 < 3 > 1'],
    // Read once: what was written as an entity stays one.
    ['&amp;lt;b&amp;gt; &amp;#39;', '&lt;b&gt; &#39;'],
    // Nothing that is decoded is left as markup, or as a character that cannot be seen.
    ['a &lt;script&gt;b&lt;/script&gt; &#60;!-- c --&#x3E; d', 'a b d'],
    ['a&#x202E;b&#8203;c&#0;d', 'abc d'],
    ['&unknown; &#1114112; &#x;', '&unknown; &#1114112; &#x;'],
  ])('reads the entities in a summary: %s', async (summary, overview) => {
    const { title } = await lookUp({ ...full, summary });

    expect(title?.overview).toBe(overview);
  });

  test('is left out of a search when it has no name', async () => {
    const fake = createFakeTvmaze([{ ...full, id: 900004, name: 'Lighthouse' }, full]);
    const nameless = async (url: string, init: RequestInit) => {
      const body = await (await fake.fetch(url, init)).text();
      return new Response(body.replaceAll('"Lighthouse"', '"\\u200b"'));
    };

    const found = await provider(nameless).search({ text: 'lighthouse' }, signal);

    expect(found.map(({ externalId }) => externalId)).toEqual(['900001']);
  });
});

describe('a TVmaze that misbehaves', () => {
  test.each([
    ['refuses for being asked too often', 429, '', 'rate_limited'],
    ['sends no seasons with a show', 200, '{"id":900001,"name":"a","genres":[]}', 'bad_response'],
    [
      'answers with another show than was asked for',
      200,
      '{"id":900002,"name":"a","genres":[],"ended":"2009-05-02","_embedded":{"seasons":[]}}',
      'bad_response',
    ],
    ['has no search to answer with', 404, '', 'bad_response'],
  ])('is named when it %s', async (_case, status, body, reason) => {
    const tvmaze = provider(async () => new Response(body, { status }));
    const call =
      status === 404
        ? tvmaze.search({ text: 'lighthouse' }, signal)
        : tvmaze.getTitle('900001', signal);

    await expect(call).rejects.toMatchObject({ provider: 'tvmaze', reason });
  });

  test('is not asked for films', async () => {
    const fake = createFakeTvmaze([full]);

    expect(await provider(fake.fetch).search({ text: 'lane', kind: 'film' }, signal)).toEqual([]);
    expect(fake.requests).toEqual([]);
  });
});
