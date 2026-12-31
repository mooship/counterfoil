import { z } from 'zod';
import {
  type CatalogueCandidate,
  CatalogueError,
  type CatalogueProvider,
  type CatalogueTitle,
  type RecordSearch,
} from '#application/ports/catalogue-provider.ts';
import type { ExternalId, TitleKind } from '#domain/title.ts';
import { cleanText } from './clean-text.ts';
import { type CatalogueTrouble, type Clock, createJsonFetcher, type Fetch } from './fetch-json.ts';

/*
 * Two services, both described in docs/data-sources.md. The full-text search finds the
 * IDs, and the query service gives only the facts needed about them. The entities
 * themselves run to hundreds of kilobytes each, too much for a Worker to parse.
 */
const SEARCH_URL = 'https://www.wikidata.org/w/api.php';
const QUERY_URL = 'https://query.wikidata.org/sparql';

/** For one search or lookup, with its attempts and waits. */
const BUDGET_MILLISECONDS = 8000;
const MAX_BYTES = 1024 * 1024;
const MAX_RESULTS = 10;
/** The search refuses more than 300 characters, not counting the classes. */
const MAX_SEARCH_LENGTH = 200;
const MAX_NAME_LENGTH = 200;
const MAX_NAMES = 20;
/** How many values of one kind are read for an item, which bounds the work of cleaning them. */
const MAX_VALUES = 40;
const ID = /^Q[1-9]\d{0,11}$/;
const ENTITY = 'http://www.wikidata.org/entity/';

/**
 * What an item is an instance of. Listed, because the search cannot follow subclasses:
 * an item of a rarer class is not found, and its title can be entered by hand.
 */
const CLASSES: Record<TitleKind, readonly string[]> = {
  film: [
    'Q11424', // film
    'Q24862', // short film
    'Q202866', // animated film
    'Q506240', // television film
    'Q93204', // documentary film
    'Q20650540', // anime film
    'Q226730', // silent film
    'Q17517379', // animated short film
    'Q29168811', // animated feature film
  ],
  series: [
    'Q5398426', // television series
    'Q1259759', // miniseries
    'Q581714', // animated series
    'Q63952888', // anime television series
    'Q117467246', // animated television series
    'Q526877', // web series
    'Q1366112', // drama television series
  ],
};

/** A date known only to the decade or century would give a wrong year. */
const dated = (property: string) =>
  `?item p:${property} ?s . ?s a wikibase:BestRank ; psv:${property} ?t . ` +
  '?t wikibase:timeValue ?value ; wikibase:timePrecision ?precision FILTER(?precision >= 9)';

const labelled = (language: string) =>
  `?item rdfs:label ?value FILTER(LANG(?value) = "${language}")`;

const PATTERNS = {
  class: '?item wdt:P31 ?value',
  label: labelled('en'),
  defaultLabel: labelled('mul'),
  originalLabel:
    '?item wdt:P364/wdt:P424 ?code . ?item rdfs:label ?value FILTER(LANG(?value) = ?code)',
  originalTitle: '?item wdt:P1476 ?value',
  language: '?item wdt:P364/wdt:P218 ?value',
  wikiLanguage: '?item wdt:P364/wdt:P424 ?value',
  genre: '?item wdt:P136/rdfs:label ?value FILTER(LANG(?value) = "en")',
  published: dated('P577'),
  started: dated('P580'),
  ended: dated('P582'),
  imdb: '?item wdt:P345 ?value',
  tvmaze: '?item wdt:P8600 ?value',
  alias: '?item skos:altLabel ?value FILTER(LANG(?value) = "en")',
};
type Field = keyof typeof PATTERNS;

/**
 * One row for each fact. The items are named again in each branch, because the newer
 * backend of the query service otherwise matches every item before narrowing.
 */
function factsQuery(ids: readonly string[], fields: readonly Field[]): string {
  const values = `VALUES ?item { ${ids.map((id) => `wd:${id}`).join(' ')} }`;
  const branches = fields.map(
    (field) => `{ ${values} ${PATTERNS[field]} BIND("${field}" AS ?field) }`,
  );
  return `SELECT ?item ?field ?value WHERE { ${branches.join(' UNION ')} }`;
}

/** The properties that hold the IDs of other catalogues, and the form of each ID. */
const HELD_AS = [
  { provider: 'imdb', property: 'P345', form: /^tt\d{1,12}$/ },
  { provider: 'tvmaze', property: 'P8600', form: /^\d{1,12}$/ },
] as const;

/**
 * The items that hold any of these IDs, and null if none of them is of a kind that can be asked
 * for. Only IDs of the right form go into the query.
 */
function holdersQuery(ids: readonly ExternalId[]): string | null {
  const branches = HELD_AS.flatMap(({ provider, property, form }) => {
    const values = ids.filter((id) => id.provider === provider && form.test(id.externalId));
    if (values.length === 0) return [];
    const list = values.map(({ externalId }) => `"${externalId}"`).join(' ');
    return [`{ VALUES ?value { ${list} } ?item wdt:${property} ?value }`];
  });
  if (branches.length === 0) return null;
  // One more than can be read, to tell that there are too many.
  return `SELECT DISTINCT ?item WHERE { ${branches.join(' UNION ')} } LIMIT ${MAX_RESULTS + 1}`;
}

const itemsSchema = z.object({
  results: z.object({ bindings: z.array(z.object({ item: z.object({ value: z.string() }) })) }),
});

const searchSchema = z.object({
  query: z.object({ search: z.array(z.object({ title: z.string() })) }),
});

const termSchema = z.object({ value: z.string(), 'xml:lang': z.string().optional() });
const factsSchema = z.object({
  results: z.object({
    bindings: z.array(z.object({ item: termSchema, field: termSchema, value: termSchema })),
  }),
});
type Term = z.infer<typeof termSchema>;
type Facts = (field: Field) => Term[];

const unique = (values: string[]) => [...new Set(values)].sort();

function textsOf(terms: readonly Term[], maxLength = MAX_NAME_LENGTH): string[] {
  const read = terms.slice(0, MAX_VALUES);
  return unique(read.map(({ value }) => cleanText(value, maxLength)).filter(Boolean));
}

function yearsOf(terms: readonly Term[]): number[] {
  // Four digits, as in every other date of the library.
  return terms
    .map(({ value }) => Number.parseInt(value, 10))
    .filter((year) => year > 0 && year <= 9999);
}

const earliest = (years: number[]) => (years.length ? Math.min(...years) : null);
const latest = (years: number[]) => (years.length ? Math.max(...years) : null);

function kindOf(facts: Facts): TitleKind | null {
  const classes = facts('class').map(({ value }) => value.replace(ENTITY, ''));
  const isA = (kind: TitleKind) => classes.some((each) => CLASSES[kind].includes(each));
  // A miniseries is often a television film too.
  if (isA('series')) return 'series';
  return isA('film') ? 'film' : null;
}

/** The language of the original title if it is one of them, which is the likeliest first. */
function languageOf(facts: Facts): string | null {
  const short = textsOf(facts('language'), 35);
  const long = textsOf(facts('wikiLanguage'), 35);
  const titled = facts('originalTitle').map((title) => title['xml:lang']);
  const matching = [...short, ...long].find((code) => titled.includes(code));
  return matching ?? short[0] ?? long[0] ?? null;
}

function namesOf(facts: Facts, language: string | null) {
  const inLanguage = (terms: Term[]) =>
    textsOf(terms.filter((term) => term['xml:lang'] === language))[0];
  const titles = facts('originalTitle');
  const original = inLanguage(titles) ?? inLanguage(facts('originalLabel')) ?? textsOf(titles)[0];
  const name = textsOf(facts('label'))[0] ?? textsOf(facts('defaultLabel'))[0] ?? original;
  if (!name) return null;
  return { name, originalName: original && original !== name ? original : null };
}

function externalIdsOf(id: string, facts: Facts): ExternalId[] {
  const matching = (field: 'imdb' | 'tvmaze', form: RegExp) =>
    unique(facts(field).map(({ value }) => value))
      .filter((value) => form.test(value))
      .map((externalId) => ({ provider: field, externalId }));
  return [
    { provider: 'wikidata', externalId: id },
    ...matching('imdb', /^tt\d{1,12}$/),
    ...matching('tvmaze', /^\d{1,12}$/),
  ];
}

/** Null for what is not a film or a series, or has no name. */
function titleOf(id: string, facts: Facts): CatalogueTitle | null {
  const kind = kindOf(facts);
  const originalLanguage = languageOf(facts);
  const names = namesOf(facts, originalLanguage);
  if (!kind || !names) return null;
  const published = yearsOf(facts('published'));
  const started = yearsOf(facts('started'));
  return {
    externalId: id,
    kind,
    ...names,
    alternativeNames: textsOf(facts('alias'))
      .filter((alias) => alias !== names.name && alias !== names.originalName)
      .slice(0, MAX_NAMES),
    year: earliest(kind === 'series' && started.length ? started : published),
    endYear: kind === 'series' ? latest(yearsOf(facts('ended'))) : null,
    runtimeMinutes: null,
    originalLanguage,
    overview: null,
    imageRef: null,
    seasons: [],
    genres: textsOf(facts('genre'), 100).slice(0, MAX_NAMES),
    externalIds: externalIdsOf(id, facts),
    source: 'wikidata',
    sourceLicence: 'CC0-1.0',
  };
}

function candidateOf(title: CatalogueTitle): CatalogueCandidate {
  const { alternativeNames, runtimeMinutes, overview, imageRef, seasons, ...candidate } = title;
  return candidate;
}

export function createWikidataCatalogue(options: {
  fetch: Fetch;
  clock: Clock;
  /** How Wikimedia can reach whoever runs this instance. Its User-Agent policy asks for it. */
  contactUrl: string;
  log?: (trouble: CatalogueTrouble) => void;
}): CatalogueProvider & RecordSearch {
  const { clock, fetch, log = () => {} } = options;
  const fetchJson = createJsonFetcher({
    provider: 'wikidata',
    hosts: [new URL(SEARCH_URL).hostname, new URL(QUERY_URL).hostname],
    userAgent: `Counterfoil/0.0 (${new URL(options.contactUrl).href})`,
    maxBytes: MAX_BYTES,
    clock,
    fetch,
    log,
  });

  function queried(query: string): URL {
    const url = new URL(QUERY_URL);
    url.search = new URLSearchParams({ query, format: 'json' }).toString();
    return url;
  }

  /** One for each ID that is a title, in the order of the IDs. */
  async function titlesOf(
    ids: readonly string[],
    fields: readonly Field[],
    limits: { signal: AbortSignal; deadline: number },
  ): Promise<CatalogueTitle[]> {
    if (ids.length === 0) return [];
    const url = queried(factsQuery(ids, fields));
    const { results } = await fetchJson(url, factsSchema, limits);
    return ids.flatMap((id) => {
      const rows = results.bindings.filter(({ item }) => item.value === ENTITY + id);
      const facts: Facts = (wanted) =>
        rows.filter(({ field }) => field.value === wanted).map(({ value }) => value);
      return titleOf(id, facts) ?? [];
    });
  }

  const allFields = Object.keys(PATTERNS) as Field[];
  const limitsFor = (signal: AbortSignal) => ({
    signal,
    deadline: clock.now() + BUDGET_MILLISECONDS,
  });

  return {
    id: 'wikidata',

    async search({ text, kind }, signal) {
      signal.throwIfAborted();
      // Only words are left, in lower case, so that nothing is read as an operator.
      const words = text
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ')
        .trim()
        .slice(0, MAX_SEARCH_LENGTH);
      if (!words) return [];
      const classes = kind ? CLASSES[kind] : [...CLASSES.film, ...CLASSES.series];
      const url = new URL(SEARCH_URL);
      url.search = new URLSearchParams({
        action: 'query',
        list: 'search',
        srsearch: `${words} haswbstatement:${classes.map((each) => `P31=${each}`).join('|')}`,
        srlimit: String(MAX_RESULTS),
        srprop: '',
        srinfo: '',
        format: 'json',
        formatversion: '2',
      }).toString();
      const limits = limitsFor(signal);
      const { query } = await fetchJson(url, searchSchema, limits);
      const ids = query.search.map(({ title }) => title).filter((title) => ID.test(title));
      const titles = await titlesOf(
        ids.slice(0, MAX_RESULTS),
        allFields.filter((field) => field !== 'alias'),
        limits,
      );
      return titles.filter((title) => !kind || title.kind === kind).map(candidateOf);
    },

    async findByExternalIds(ids, signal) {
      signal.throwIfAborted();
      const limits = limitsFor(signal);
      const query = holdersQuery(ids);
      const found = query ? await fetchJson(queried(query), itemsSchema, limits) : null;
      const items = unique([
        ...ids.filter(({ provider }) => provider === 'wikidata').map((id) => id.externalId),
        ...(found?.results.bindings.map(({ item }) => item.value.replace(ENTITY, '')) ?? []),
      ]).filter((id) => ID.test(id));
      if (items.length > MAX_RESULTS) throw new CatalogueError('wikidata', 'bad_response');
      return titlesOf(items, allFields, limits);
    },

    async getTitle(externalId, signal) {
      signal.throwIfAborted();
      if (!ID.test(externalId)) return null;
      const [title] = await titlesOf([externalId], allFields, limitsFor(signal));
      return title ?? null;
    },
  };
}
