import { z } from 'zod';
import type {
  CatalogueCandidate,
  CatalogueProvider,
  CatalogueTitle,
} from '#application/ports/catalogue-provider.ts';
import type { Season } from '#domain/season.ts';
import { cleanText } from './clean-text.ts';
import { type CatalogueTrouble, type Clock, createJsonFetcher, type Fetch } from './fetch-json.ts';
import { isTvmazeImage } from './tvmaze-image.ts';
import { languageCode } from './tvmaze-language.ts';

/*
 * Series only, from the public API described in docs/data-sources.md. Its data is
 * CC BY-SA, so every record says so, and whoever shows it must credit TVmaze.
 */
const API_URL = 'https://api.tvmaze.com';

/** For one search or lookup, with its attempts and waits. */
const BUDGET_MILLISECONDS = 8000;
const MAX_BYTES = 512 * 1024;
const MAX_RESULTS = 10;
const MAX_SEARCH_LENGTH = 200;
const MAX_NAME_LENGTH = 200;
const MAX_GENRES = 20;
const MAX_OVERVIEW_LENGTH = 5000;
const MAX_SEASONS = 100;
const FIRST_SEASON_DAY = '1900-01-01';
const MAX_YEARS_AHEAD = 10;
const ID = /^[1-9]\d{0,11}$/;
const DAY = z.iso.date();

const showSchema = z.object({
  id: z.int().positive(),
  name: z.string(),
  language: z.string().nullish(),
  genres: z.array(z.string()),
  premiered: z.string().nullish(),
  ended: z.string().nullish(),
  runtime: z.number().nullish(),
  averageRuntime: z.number().nullish(),
  summary: z.string().nullish(),
  image: z.object({ medium: z.string().nullish() }).nullish(),
  externals: z.object({ imdb: z.string().nullish() }).nullish(),
});
type Show = z.infer<typeof showSchema>;

const seasonSchema = z.object({
  number: z.number().nullish(),
  name: z.string().nullish(),
  episodeOrder: z.number().nullish(),
  premiereDate: z.string().nullish(),
});

const searchSchema = z.array(z.object({ show: showSchema }));
// The seasons are required, so that an answer without them is never read as a series with none.
const titleSchema = showSchema
  .extend({ _embedded: z.object({ seasons: z.array(seasonSchema) }) })
  .nullable();

const dayOf = (text: string | null | undefined) => (DAY.safeParse(text).success ? text : null);

function yearOf(text: string | null | undefined): number | null {
  const day = dayOf(text);
  return day ? Number.parseInt(day, 10) || null : null;
}

const countOf = (value: number | null | undefined) =>
  value && Number.isSafeInteger(value) && value > 0 ? value : null;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  quot: '"',
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  agrave: 'à',
  aacute: 'á',
  auml: 'ä',
  ccedil: 'ç',
  egrave: 'è',
  eacute: 'é',
  iacute: 'í',
  ntilde: 'ñ',
  oacute: 'ó',
  ouml: 'ö',
  uacute: 'ú',
  uuml: 'ü',
};

/** Reads each entity once, and leaves as written what it does not know. */
function decoded(text: string): string {
  return text.replace(/&(#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,6});/gi, (entity, name: string) => {
    if (!name.startsWith('#')) {
      return Object.hasOwn(NAMED_ENTITIES, name) ? (NAMED_ENTITIES[name] ?? entity) : entity;
    }
    // `Number` reads `0x2014` as hexadecimal.
    const digits = name.slice(1);
    const point = Number(/^x/i.test(digits) ? `0${digits}` : digits);
    return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

/** TVmaze writes summaries in HTML. What is left is plain text in one paragraph. */
function overviewOf(summary: string | null | undefined): string | null {
  // Cut before anything is done to it, as `cleanText` does.
  const spaced = (summary ?? '')
    .slice(0, MAX_OVERVIEW_LENGTH * 2)
    .replace(/<\/p>|<br\s*\/?>/gi, ' ');
  // Decoded before cleaning, never after, so that what an entity spells out is cleaned
  // too: no tag and no hidden character comes of it.
  return cleanText(decoded(spaced), MAX_OVERVIEW_LENGTH) || null;
}

/** In lower case and without hyphens, as Wikidata names its genres. */
function genresOf(genres: readonly string[]): string[] {
  const cleaned = genres
    .slice(0, MAX_GENRES)
    .map((genre) => cleanText(genre, 100).toLowerCase().replaceAll('-', ' '));
  return [...new Set(cleaned.filter(Boolean))].sort();
}

function lastSeasonDay(now: number): string {
  const day = new Date(now);
  day.setUTCFullYear(day.getUTCFullYear() + MAX_YEARS_AHEAD);
  return day.toISOString().slice(0, 10);
}

/** A date that cannot be right is left out, as a wrong one would decide what is new. */
function seasonsOf(seasons: readonly z.infer<typeof seasonSchema>[], now: number): Season[] {
  const last = lastSeasonDay(now);
  const byNumber = new Map<number, Season>();
  for (const season of seasons.slice(0, MAX_SEASONS)) {
    const number = countOf(season.number);
    if (number === null || byNumber.has(number)) continue;
    const day = dayOf(season.premiereDate);
    byNumber.set(number, {
      number,
      name: cleanText(season.name ?? '', MAX_NAME_LENGTH) || null,
      episodeCount: countOf(season.episodeOrder),
      premieredOn: day && day >= FIRST_SEASON_DAY && day <= last ? day : null,
    });
  }
  return [...byNumber.values()].sort((one, other) => one.number - other.number);
}

/** Null for a show with no name that can be read. */
function candidateOf(show: Show): CatalogueCandidate | null {
  const name = cleanText(show.name, MAX_NAME_LENGTH);
  if (!name) return null;
  const externalId = String(show.id);
  const imdb = show.externals?.imdb;
  return {
    externalId,
    kind: 'series',
    name,
    originalName: null,
    year: yearOf(show.premiered),
    endYear: yearOf(show.ended),
    originalLanguage: languageCode(show.language),
    genres: genresOf(show.genres),
    externalIds: [
      { provider: 'tvmaze', externalId },
      ...(imdb && /^tt\d{1,12}$/.test(imdb) ? [{ provider: 'imdb', externalId: imdb }] : []),
    ],
    source: 'tvmaze',
    sourceLicence: 'CC-BY-SA-4.0',
  };
}

export function createTvmazeCatalogue(options: {
  fetch: Fetch;
  clock: Clock;
  /** How TVmaze can reach whoever runs this instance, sent in the User-Agent. */
  contactUrl: string;
  log?: (trouble: CatalogueTrouble) => void;
}): CatalogueProvider {
  const { clock, fetch, log = () => {} } = options;
  const fetchJson = createJsonFetcher({
    provider: 'tvmaze',
    hosts: [new URL(API_URL).hostname],
    userAgent: `Counterfoil/0.0 (${new URL(options.contactUrl).href})`,
    maxBytes: MAX_BYTES,
    clock,
    fetch,
    log,
  });
  const limitsFor = (signal: AbortSignal) => ({
    signal,
    deadline: clock.now() + BUDGET_MILLISECONDS,
  });

  return {
    id: 'tvmaze',

    async search({ text, kind }, signal) {
      signal.throwIfAborted();
      const words = text.trim().slice(0, MAX_SEARCH_LENGTH).toWellFormed();
      // TVmaze holds no films, so it is not asked for one.
      if (!words || kind === 'film') return [];
      const url = new URL('/search/shows', API_URL);
      url.searchParams.set('q', words);
      const found = await fetchJson(url, searchSchema, limitsFor(signal));
      return found.slice(0, MAX_RESULTS).flatMap(({ show }) => candidateOf(show) ?? []);
    },

    async getTitle(externalId, signal): Promise<CatalogueTitle | null> {
      signal.throwIfAborted();
      if (!ID.test(externalId)) return null;
      const url = new URL(`/shows/${externalId}`, API_URL);
      url.searchParams.set('embed', 'seasons');
      // Taken at its word, the record of another show would overwrite what is known of this one.
      const own = titleSchema.refine((show) => !show || String(show.id) === externalId);
      const show = await fetchJson(url, own, {
        ...limitsFor(signal),
        nullIfNotFound: true,
      });
      const candidate = show && candidateOf(show);
      if (!candidate) return null;
      const image = show.image?.medium;
      return {
        ...candidate,
        alternativeNames: [],
        runtimeMinutes: countOf(show.runtime) ?? countOf(show.averageRuntime),
        overview: overviewOf(show.summary),
        imageRef: image && isTvmazeImage(image) ? image : null,
        seasons: seasonsOf(show._embedded.seasons, clock.now()),
      };
    },
  };
}
