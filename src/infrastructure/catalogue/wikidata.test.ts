import { describe, expect, test } from 'vitest';
import { createFakeClock } from './fake-clock.ts';
import { createFakeWikidata, type Fact } from './fake-wikidata.ts';
import { createWikidataCatalogue } from './wikidata.ts';

const { signal } = new AbortController();

function setUp(items: Record<string, Fact[]>) {
  const fake = createFakeWikidata(items);
  const catalogue = createWikidataCatalogue({
    fetch: fake.fetch,
    clock: createFakeClock().clock,
    contactUrl: 'https://owner.example/contact',
  });
  return { catalogue, requests: fake.requests };
}

const film: Fact[] = [
  ['class', 'Q11424'],
  ['label', 'The Paper Lighthouse', 'en'],
];

const titleOf = (facts: Fact[]) => setUp({ Q1: facts }).catalogue.getTitle('Q1', signal);

describe('requests', () => {
  test('send a User-Agent built from the contact address', async () => {
    const { catalogue, requests } = setUp({ Q1: film });

    await catalogue.search({ text: 'lighthouse' }, signal);

    expect(requests.map(({ url }) => url.origin + url.pathname)).toEqual([
      'https://www.wikidata.org/w/api.php',
      'https://query.wikidata.org/sparql',
    ]);
    for (const { headers } of requests) {
      expect(headers).toMatchObject({
        'User-Agent': 'Counterfoil/0.0 (https://owner.example/contact)',
      });
    }
  });

  test('keep the words searched for and nothing that the search reads as a command', async () => {
    const { catalogue, requests } = setUp({});

    await catalogue.search({ text: ' -Night OR "Day": haswbstatement:P31=Q5 * o’Brien ' }, signal);

    const [sent] = requests;
    expect(sent?.url.searchParams.get('srsearch')).toMatch(
      /^night or day haswbstatement p31 q5 o’brien haswbstatement:P31=Q\d+(\|P31=Q\d+)*$/,
    );
  });

  test('cut a search to what the service accepts', async () => {
    const { catalogue, requests } = setUp({});

    await catalogue.search({ text: 'a'.repeat(1000) }, signal);

    const sent = requests[0]?.url.searchParams.get('srsearch') ?? '';
    expect(sent.indexOf(' haswbstatement:')).toBe(200);
  });

  test('are not made for a search with no words, or an ID that is not one', async () => {
    const { catalogue, requests } = setUp({});

    expect(await catalogue.search({ text: ' :"* ' }, signal)).toEqual([]);
    expect(await catalogue.getTitle('Q1 } UNION { ?item ?p ?o', signal)).toBeNull();
    expect(await catalogue.getTitle('Q0', signal)).toBeNull();
    expect(requests).toEqual([]);
  });

  test('never ask for anything from TMDB', async () => {
    const { catalogue, requests } = setUp({ Q1: film });

    await catalogue.search({ text: 'lighthouse' }, signal);
    await catalogue.getTitle('Q1', signal);

    // P4947, P4983 and their kin are the properties that hold TMDB's identifiers.
    const sent = requests.map(({ url }) => decodeURIComponent(url.href)).join(' ');
    expect(sent).not.toMatch(/tmdb|themoviedb|P4947\b|P4983\b|P4985\b|P7822\b/i);
  });
});

describe('kind', () => {
  test.each([
    ['a film', ['Q11424'], 'film'],
    ['a television film', ['Q506240'], 'film'],
    ['a series', ['Q5398426'], 'series'],
    ['a miniseries', ['Q1259759'], 'series'],
    ['both a television film and a miniseries', ['Q506240', 'Q1259759'], 'series'],
  ])('of %s is %s', async (_case, classes, kind) => {
    const facts: Fact[] = [
      ['label', 'Lantern', 'en'],
      ...classes.map((each): Fact => ['class', each]),
    ];

    expect(await titleOf(facts)).toMatchObject({ kind });
  });

  test('is neither for a season, a book or an item with no class, which are left out', async () => {
    for (const facts of [[['class', 'Q3464665']], [['class', 'Q571']], []] satisfies Fact[][]) {
      expect(await titleOf([['label', 'Lantern', 'en'], ...facts])).toBeNull();
    }
  });
});

describe('name', () => {
  const nameOf = async (...facts: Fact[]) => {
    const found = await titleOf([['class', 'Q11424'], ...facts]);
    return found && { name: found.name, originalName: found.originalName };
  };
  const japanese: Fact[] = [
    ['language', 'ja'],
    ['originalTitle', 'The Lamp', 'en'],
    ['originalTitle', '紙の灯台', 'ja'],
  ];

  test('is the English label, with the title in the original language', async () => {
    expect(await nameOf(['label', 'Paper Lighthouse', 'en'], ...japanese)).toEqual({
      name: 'Paper Lighthouse',
      originalName: '紙の灯台',
    });
  });

  test('without an English label is the one for all languages', async () => {
    expect(await nameOf(['defaultLabel', 'Kami', 'mul'], ...japanese)).toEqual({
      name: 'Kami',
      originalName: '紙の灯台',
    });
  });

  test('without either is the original title, or the label in that language', async () => {
    expect(await nameOf(...japanese)).toEqual({ name: '紙の灯台', originalName: null });
    expect(await nameOf(['language', 'ja'], ['originalLabel', '灯台', 'ja'])).toEqual({
      name: '灯台',
      originalName: null,
    });
  });

  test('leaves out an item that has none at all', async () => {
    expect(await nameOf()).toBeNull();
    expect(await nameOf(['label', '<br>', 'en'])).toBeNull();
  });

  test('comes with the other names, once each', async () => {
    const found = await titleOf([
      ...film,
      ['alias', 'Paper Light', 'en'],
      ['alias', 'The Paper Lighthouse', 'en'],
      ['alias', 'Lamp', 'en'],
      ['alias', 'Paper <i>Light</i>', 'en'],
    ]);

    expect(found?.alternativeNames).toEqual(['Lamp', 'Paper Light']);
  });
});

describe('facts', () => {
  test('take the earliest of several dates of publication for a film', async () => {
    const found = await titleOf([
      ...film,
      ['published', '1988-03-01T00:00:00Z'],
      ['published', '1987-12-24T00:00:00Z'],
      ['started', '1950-01-01T00:00:00Z'],
      ['ended', '1990-01-01T00:00:00Z'],
    ]);

    expect(found).toMatchObject({ year: 1987, endYear: null });
  });

  test('take the start and end of a series, or else when it was published', async () => {
    const series: Fact[] = [
      ['class', 'Q5398426'],
      ['label', 'Lantern', 'en'],
      ['published', '2003-01-01T00:00:00Z'],
    ];

    expect(await titleOf(series)).toMatchObject({ year: 2003, endYear: null });
    expect(
      await titleOf([
        ...series,
        ['started', '2004-09-01T00:00:00Z'],
        ['ended', '2006-01-01T00:00:00Z'],
        ['ended', '2009-01-01T00:00:00Z'],
      ]),
    ).toMatchObject({ year: 2004, endYear: 2009 });
  });

  test('list each genre once, cleaned and in order', async () => {
    const found = await titleOf([
      ...film,
      ['genre', 'mystery film', 'en'],
      ['genre', 'drama\u202E film', 'en'],
      ['genre', 'mystery film', 'en'],
    ]);

    expect(found?.genres).toEqual(['drama film', 'mystery film']);
  });

  test.each([
    [
      'the code of two letters',
      [
        ['language', 'fr'],
        ['wikiLanguage', 'oc'],
      ],
      'fr',
    ],
    ['the Wikimedia code if there is no other', [['wikiLanguage', 'yue']], 'yue'],
    [
      'that of the original title, of several',
      [
        ['language', 'de'],
        ['language', 'sv'],
        ['originalTitle', 'Lykta', 'sv'],
      ],
      'sv',
    ],
    [
      'the first in order, of several',
      [
        ['language', 'sv'],
        ['language', 'de'],
      ],
      'de',
    ],
    ['nothing if none is given', [], null],
  ] satisfies [string, Fact[], string | null][])('give as language %s', async (_c, facts, code) => {
    expect(await titleOf([...film, ...facts])).toMatchObject({ originalLanguage: code });
  });

  test('keep the IDs of IMDb and TVmaze, when they are what they say', async () => {
    const found = await titleOf([
      ...film,
      ['imdb', 'tt9900001'],
      ['tvmaze', '9900'],
      ['imdb', 'nm0000001'],
      ['tvmaze', 'not-a-number'],
    ]);

    expect(found?.externalIds).toEqual([
      { provider: 'wikidata', externalId: 'Q1' },
      { provider: 'imdb', externalId: 'tt9900001' },
      { provider: 'tvmaze', externalId: '9900' },
    ]);
  });

  test('come with their source and licence', async () => {
    expect(await titleOf(film)).toMatchObject({ source: 'wikidata', sourceLicence: 'CC0-1.0' });
  });
});

test('search keeps the order of the search, and the kind asked for', async () => {
  const { catalogue } = setUp({
    Q2: [
      ['class', 'Q11424'],
      ['label', 'Lantern Two', 'en'],
    ],
    Q1: [
      ['class', 'Q506240'],
      ['class', 'Q1259759'],
      ['label', 'Lantern One', 'en'],
    ],
  });

  const both = await catalogue.search({ text: 'lantern' }, signal);
  const films = await catalogue.search({ text: 'lantern', kind: 'film' }, signal);

  expect(both.map(({ externalId }) => externalId)).toEqual(['Q2', 'Q1']);
  expect(films.map(({ externalId }) => externalId)).toEqual(['Q2']);
});
