import type { LibraryCopy, ViewingLine } from '#application/ports/library-copy.ts';
import type { ExportList } from '#domain/export-file.ts';
import { withSafeErrors } from './safe-errors.ts';

/*
 * SQLite writes the JSON, as the Worker has no time to (SPEC.md 17.1). The CSV is made from it. Every name and every
 * piece of SQL here is fixed, and the two values are bound.
 */

/**
 * Read at a time at most. Those that no longer fit are read again for the next piece, and the
 * free plan counts every row that is read.
 */
const ROWS_PER_PIECE = 200;

const iso = (column: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${column} / 1000.0, 'unixepoch')`;
const flag = (column: string) => `json(iif(${column}, 'true', 'false'))`;

/** `'id', titles.id, …`, with the name in the file on the left. */
const objectOf = (fields: Record<string, string>) =>
  `json_object(${Object.entries(fields)
    .map(([name, sql]) => `'${name}', ${sql}`)
    .join(', ')})`;

const written = (table: string) => ({
  createdAt: iso(`${table}.created_at`),
  updatedAt: iso(`${table}.updated_at`),
});

const tagsOf = (stub: string) => `(
  SELECT json_group_array(name) FROM (
    SELECT tags.name FROM stub_tags JOIN tags ON tags.id = stub_tags.tag_id
    WHERE stub_tags.stub_id = ${stub} ORDER BY tags.name
  )
)`;

type Source = {
  from: string;
  /** What the rows are in the order of, and are asked for by. */
  id: string;
  fields: Record<string, string>;
};

const records: Record<ExportList, Source> = {
  titles: {
    from: 'titles',
    id: 'titles.id',
    fields: {
      id: 'titles.id',
      kind: 'titles.kind',
      name: 'titles.name',
      originalName: 'titles.original_name',
      alternativeNames: 'json(titles.alternative_names)',
      year: 'titles.year',
      endYear: 'titles.end_year',
      runtimeMinutes: 'titles.runtime_minutes',
      originalLanguage: 'titles.original_language',
      overview: 'titles.overview',
      imageRef: 'titles.image_ref',
      genres: `(
        SELECT json_group_array(name) FROM (
          SELECT genres.name FROM title_genres JOIN genres ON genres.id = title_genres.genre_id
          WHERE title_genres.title_id = titles.id ORDER BY genres.name
        )
      )`,
      externalIds: `(
        SELECT json_group_array(json_object('provider', provider, 'externalId', external_id))
        FROM (
          SELECT provider, external_id FROM title_external_ids
          WHERE title_id = titles.id ORDER BY provider, external_id
        )
      )`,
      source: 'titles.source',
      sourceLicence: 'titles.source_licence',
      refreshedAt: iso('titles.refreshed_at'),
      seasons: `(
        SELECT json_group_array(${objectOf({
          number: 'number',
          name: 'name',
          episodeCount: 'episode_count',
          premieredOn: 'premiered_on',
          ...written('own'),
        })})
        FROM (SELECT * FROM seasons WHERE title_id = titles.id ORDER BY number) AS own
      )`,
      seasonsFrom: `(
        SELECT ${objectOf({
          provider: 'provider',
          externalId: 'external_id',
          endYear: 'end_year',
          answeredAt: iso('season_refreshes.answered_at'),
          ...written('season_refreshes'),
        })}
        FROM season_refreshes WHERE title_id = titles.id
      )`,
      ...written('titles'),
    },
  },
  stubs: {
    from: 'stubs',
    id: 'stubs.id',
    fields: {
      id: 'stubs.id',
      titleId: 'stubs.title_id',
      status: 'stubs.status',
      rating: 'stubs.rating',
      reaction: 'stubs.reaction',
      reasons: 'json(stubs.reasons)',
      whereWatched: 'stubs.where_watched',
      colour: 'stubs.colour',
      ratedAfterSeason: 'stubs.rated_after_season',
      localSeasonDates: 'json(stubs.local_season_dates)',
      tags: tagsOf('stubs.id'),
      watchlistPosition: 'stubs.watchlist_position',
      version: 'stubs.version',
      ...written('stubs'),
    },
  },
  viewings: {
    from: 'viewings',
    id: 'viewings.id',
    fields: {
      id: 'viewings.id',
      stubId: 'viewings.stub_id',
      seasonNumber: 'viewings.season_number',
      watchedOn: 'viewings.watched_on',
      datePrecision: 'viewings.date_precision',
      completed: flag('viewings.completed'),
      rating: 'viewings.rating',
      reaction: 'viewings.reaction',
      reasons: 'json(viewings.reasons)',
      ...written('viewings'),
    },
  },
  suggestions: {
    from: 'suggestions',
    id: 'suggestions.id',
    fields: {
      id: 'suggestions.id',
      titleId: 'suggestions.title_id',
      reason: 'suggestions.reason',
      outcome: 'suggestions.outcome',
      outcomeReason: 'suggestions.outcome_reason',
      ...written('suggestions'),
    },
  },
  tasteRules: {
    from: 'taste_rules',
    id: 'taste_rules.id',
    fields: {
      id: 'taste_rules.id',
      kind: 'taste_rules.kind',
      text: 'taste_rules.text',
      active: flag('taste_rules.active'),
      ...written('taste_rules'),
    },
  },
  changes: {
    from: 'changes',
    id: 'changes.id',
    fields: {
      id: 'changes.id',
      writeId: 'changes.write_id',
      actor: 'changes.actor',
      clientId: 'changes.client_id',
      clientName: 'changes.client_name',
      operation: 'changes.operation',
      entity: 'changes.entity',
      before: 'json(changes.before)',
      after: 'json(changes.after)',
      createdAt: iso('changes.created_at'),
      undoneAt: iso('changes.undone_at'),
    },
  },
};

const viewingLines: Source = {
  from: `viewings
    JOIN stubs ON stubs.id = viewings.stub_id
    JOIN titles ON titles.id = stubs.title_id`,
  id: 'viewings.id',
  fields: {
    title: 'titles.name',
    kind: 'titles.kind',
    year: 'titles.year',
    season: 'viewings.season_number',
    watchedOn: `CASE viewings.date_precision
      WHEN 'month' THEN substr(viewings.watched_on, 1, 7)
      WHEN 'year' THEN substr(viewings.watched_on, 1, 4)
      ELSE viewings.watched_on END`,
    datePrecision: 'viewings.date_precision',
    completed: flag('viewings.completed'),
    rating: 'viewings.rating',
    reaction: 'viewings.reaction',
    reasons: 'json(viewings.reasons)',
    whereWatched: 'stubs.where_watched',
    titleRating: 'stubs.rating',
    titleReaction: 'stubs.reaction',
    titleReasons: 'json(stubs.reasons)',
    tags: tagsOf('stubs.id'),
  } satisfies Record<keyof ViewingLine, string>,
};

/** The statement for a source. Rows until the bytes before one reach the limit, so the first is always among them. */
const pieceOf = ({ from, id, fields }: Source) => `
  WITH page AS (
    SELECT ${id} AS id, ${objectOf(fields)} AS line
    FROM ${from} WHERE ${id} > ?1 ORDER BY ${id} LIMIT ${ROWS_PER_PIECE}
  ),
  sized AS (SELECT id, line, length(CAST(line AS BLOB)) AS bytes FROM page),
  placed AS (SELECT *, sum(bytes) OVER (ORDER BY id) - bytes AS bytes_before FROM sized)
  SELECT group_concat(line, ',' || char(10) ORDER BY id) AS rows, sum(bytes) AS bytes,
    max(id) AS last
  FROM placed WHERE bytes_before < ?2`;

/**
 * Every write to the library adds a change, and none is ever taken away. Seasons and
 * preferences are written without one, but never without a new time.
 */
const MARK = `SELECT concat_ws(' ',
  (SELECT count(*) || ' ' || coalesce(max(id), '') FROM changes),
  ${['seasons', 'season_refreshes', 'preferences']
    .map((table) => `(SELECT count(*) || ' ' || coalesce(sum(updated_at), 0) FROM ${table})`)
    .join(', ')}
) AS mark`;

// Made once, as a large library asks for each of them many times.
const recordPieces = Object.fromEntries(
  Object.entries(records).map(([list, source]) => [list, pieceOf(source)]),
) as Record<ExportList, string>;
const viewingPiece = pieceOf(viewingLines);

type PieceRow = { rows: string | null; bytes: number; last: string };

export function createD1LibraryCopy(d1: D1Database): LibraryCopy {
  async function readPiece(statement: string, after: string, bytes: number) {
    const { results } = await d1.prepare(statement).bind(after, bytes).all<PieceRow>();
    const [piece] = results;
    return piece && piece.rows !== null ? { ...piece, rows: piece.rows } : null;
  }

  return withSafeErrors<LibraryCopy>({
    async readMark() {
      const { results } = await d1.prepare(MARK).all<{ mark: string }>();
      return String(results[0]?.mark);
    },
    readRecords: (list, after, bytes) => readPiece(recordPieces[list], after, bytes),
    async readViewings(after, bytes) {
      const piece = await readPiece(viewingPiece, after, bytes);
      return piece && { ...piece, rows: JSON.parse(`[${piece.rows}]`) as ViewingLine[] };
    },
  });
}
