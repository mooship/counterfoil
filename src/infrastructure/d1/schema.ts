import { type SQL, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { Scope } from '#domain/access.ts';
import { type Actor, actorSchema, type ChangeEntity } from '#domain/change.ts';
import type { ExportList } from '#domain/export-file.ts';
import { ratingSchema } from '#domain/rating.ts';
import type { Reason } from '#domain/reasons.ts';
import type { JobErrorCode, JobName } from '#domain/scheduled-job.ts';
import type { LocalSeasonDate } from '#domain/season.ts';
import { type Status, statusSchema } from '#domain/status.ts';
import { stubColourSchema } from '#domain/stub-colour.ts';
import { type SuggestionOutcome, suggestionOutcomeSchema } from '#domain/suggestion.ts';
import { type TasteRuleKind, tasteRuleKindSchema } from '#domain/taste-rule.ts';
import { type TitleKind, titleKindSchema } from '#domain/title.ts';
import { datePrecisionSchema, type ViewingDate } from '#domain/viewing-date.ts';

/*
 * No foreign key cascades. D1 cannot switch foreign keys off, so rebuilding a
 * table deletes its rows for a moment, and a cascade would silently take the
 * child rows with them. Without one, a careless rebuild or delete fails instead.
 *
 * Search and the triggers are beyond Drizzle, and live only in the migrations.
 */

/** Migrations hold fixed SQL, so values are written into it and not bound. */
function oneOf(column: AnySQLiteColumn, values: readonly (string | number)[]): SQL {
  const list = values.map((value) => (typeof value === 'string' ? `'${value}'` : value));
  return sql`${column} in (${sql.raw(list.join(', '))})`;
}

/** Without the type, SQLite would accept 7.5, and any text at all as a number above zero. */
function wholeNumber(column: AnySQLiteColumn, range: SQL): SQL {
  return sql`${column} is null or (typeof(${column}) = 'integer' and ${column} ${range})`;
}

function validRating(column: AnySQLiteColumn): SQL {
  const { minValue, maxValue } = ratingSchema.unwrap();
  return wholeNumber(column, sql.raw(`between ${minValue} and ${maxValue}`));
}

/** SQLite's date() turns 30 February into 2 March, so only a real date equals itself. */
function realDate(column: AnySQLiteColumn): SQL {
  return sql`${column} is date(${column})`;
}

const id = () => text('id').primaryKey();
const createdAt = () => integer('created_at', { mode: 'timestamp_ms' }).notNull();
const timestamps = () => ({
  createdAt: createdAt(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export const titles = sqliteTable(
  'titles',
  {
    id: id(),
    kind: text('kind').$type<TitleKind>().notNull(),
    name: text('name').notNull(),
    originalName: text('original_name'),
    alternativeNames: text('alternative_names', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    year: integer('year'),
    endYear: integer('end_year'),
    runtimeMinutes: integer('runtime_minutes'),
    originalLanguage: text('original_language'),
    overview: text('overview'),
    imageRef: text('image_ref'),
    source: text('source').notNull(),
    sourceLicence: text('source_licence'),
    refreshedAt: integer('refreshed_at', { mode: 'timestamp_ms' }),
    ...timestamps(),
  },
  (table) => [
    check('titles_kind', oneOf(table.kind, titleKindSchema.options)),
    check(
      'titles_alternative_names',
      sql`json_valid(${table.alternativeNames}) and json_type(${table.alternativeNames}) = 'array'`,
    ),
  ],
);

export const titleExternalIds = sqliteTable(
  'title_external_ids',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.externalId] }),
    index('title_external_ids_title_id').on(table.titleId),
  ],
);

export const genres = sqliteTable(
  'genres',
  { id: id(), name: text('name').notNull(), ...timestamps() },
  (table) => [uniqueIndex('genres_name').on(table.name)],
);

export const titleGenres = sqliteTable(
  'title_genres',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
    genreId: text('genre_id')
      .notNull()
      .references(() => genres.id),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.genreId] }),
    index('title_genres_genre_id').on(table.genreId),
  ],
);

export const seasons = sqliteTable(
  'seasons',
  {
    id: id(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
    number: integer('number').notNull(),
    name: text('name'),
    episodeCount: integer('episode_count'),
    premieredOn: text('premiered_on'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('seasons_title_id_number').on(table.titleId, table.number),
    check('seasons_number', wholeNumber(table.number, sql`>= 0`)),
    check('seasons_premiered_on', realDate(table.premieredOn)),
  ],
);

/**
 * Which catalogue record a series' seasons came from. A season with a later `created_at`
 * than its series has here was announced since the seasons were first asked for.
 */
export const seasonRefreshes = sqliteTable(
  'season_refreshes',
  {
    titleId: text('title_id')
      .primaryKey()
      .references(() => titles.id),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    /** Set once the catalogue says that the series has ended. The title's own is the owner's. */
    endYear: integer('end_year'),
    /** When the catalogue last answered. Null in a row from before this was kept. */
    answeredAt: integer('answered_at', { mode: 'timestamp_ms' }),
    ...timestamps(),
  },
  (table) => [check('season_refreshes_end_year', wholeNumber(table.endYear, sql`>= 0`))],
);

export const stubs = sqliteTable(
  'stubs',
  {
    id: id(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
    status: text('status').$type<Status>().notNull(),
    rating: integer('rating'),
    reaction: text('reaction'),
    reasons: text('reasons', { mode: 'json' }).$type<Reason[]>().notNull().default([]),
    whereWatched: text('where_watched'),
    colour: integer('colour'),
    /** The latest finished season when the rating or reaction was last written. */
    ratedAfterSeason: integer('rated_after_season'),
    /** The owner's own days for seasons, apart from what the catalogue gives. */
    localSeasonDates: text('local_season_dates', { mode: 'json' })
      .$type<LocalSeasonDate[]>()
      .notNull()
      .default([]),
    /** Where the title is on the watchlist, lowest first. Null unless it is wanted. */
    watchlistPosition: integer('watchlist_position'),
    version: integer('version').notNull().default(1),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('stubs_title_id').on(table.titleId),
    index('stubs_status_updated_at').on(table.status, table.updatedAt),
    index('stubs_updated_at').on(table.updatedAt),
    index('stubs_rating_id').on(table.rating, table.id),
    check('stubs_status', oneOf(table.status, statusSchema.options)),
    check('stubs_rating', validRating(table.rating)),
    check('stubs_colour', oneOf(table.colour, [...stubColourSchema.values])),
    check('stubs_version', wholeNumber(table.version, sql`>= 1`)),
  ],
);

export const viewings = sqliteTable(
  'viewings',
  {
    id: id(),
    stubId: text('stub_id')
      .notNull()
      .references(() => stubs.id),
    /** Null for films, which a trigger enforces because the kind is on the title. */
    seasonNumber: integer('season_number'),
    watchedOn: text('watched_on'),
    datePrecision: text('date_precision').$type<ViewingDate['datePrecision']>().notNull(),
    completed: integer('completed', { mode: 'boolean' }).notNull(),
    rating: integer('rating'),
    reaction: text('reaction'),
    reasons: text('reasons', { mode: 'json' }).$type<Reason[]>().notNull().default([]),
    ...timestamps(),
  },
  (table) => [
    index('viewings_stub_id_watched_on').on(table.stubId, table.watchedOn),
    index('viewings_watched_on').on(table.watchedOn),
    check('viewings_season_number', wholeNumber(table.seasonNumber, sql`>= 0`)),
    check('viewings_watched_on', realDate(table.watchedOn)),
    check('viewings_date_precision', oneOf(table.datePrecision, datePrecisionSchema.options)),
    check(
      'viewings_unknown_date',
      sql`(${table.watchedOn} is null) = (${table.datePrecision} = 'unknown')`,
    ),
    check('viewings_completed', oneOf(table.completed, [0, 1])),
    check('viewings_rating', validRating(table.rating)),
  ],
);

export const tags = sqliteTable(
  'tags',
  { id: id(), name: text('name').notNull(), ...timestamps() },
  (table) => [uniqueIndex('tags_name').on(table.name)],
);

export const stubTags = sqliteTable(
  'stub_tags',
  {
    stubId: text('stub_id')
      .notNull()
      .references(() => stubs.id),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.stubId, table.tagId] }),
    index('stub_tags_tag_id').on(table.tagId),
  ],
);

export const suggestions = sqliteTable(
  'suggestions',
  {
    id: id(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
    reason: text('reason').notNull(),
    outcome: text('outcome').$type<SuggestionOutcome>().notNull().default('open'),
    outcomeReason: text('outcome_reason'),
    ...timestamps(),
  },
  (table) => [
    index('suggestions_title_id').on(table.titleId),
    index('suggestions_outcome_updated_at').on(table.outcome, table.updatedAt),
    check('suggestions_outcome', oneOf(table.outcome, suggestionOutcomeSchema.options)),
  ],
);

export const tasteRules = sqliteTable(
  'taste_rules',
  {
    id: id(),
    kind: text('kind').$type<TasteRuleKind>().notNull(),
    text: text('text').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    ...timestamps(),
  },
  (table) => [
    index('taste_rules_active_created_at').on(table.active, table.createdAt),
    check('taste_rules_kind', oneOf(table.kind, tasteRuleKindSchema.options)),
    check('taste_rules_active', oneOf(table.active, [0, 1])),
  ],
);

/**
 * Append-only, enforced by triggers and by WITHOUT ROWID, which only the
 * migrations can say. Its UUIDv7 keys already sort by time.
 */
export const changes = sqliteTable(
  'changes',
  {
    id: id(),
    actor: text('actor').$type<Actor>().notNull(),
    /** Which client it was, whatever it called itself. */
    clientId: text('client_id'),
    clientName: text('client_name'),
    operation: text('operation').notNull(),
    entity: text('entity').$type<ChangeEntity>().notNull(),
    entityId: text('entity_id').notNull(),
    before: text('before', { mode: 'json' }),
    after: text('after', { mode: 'json' }),
    undoneAt: integer('undone_at', { mode: 'timestamp_ms' }),
    /** Shared by the changes made together, which are undone together. */
    writeId: text('write_id'),
    createdAt: createdAt(),
  },
  (table) => [
    index('changes_entity_id_id').on(table.entityId, table.id),
    index('changes_write_id').on(table.writeId),
    check('changes_actor', oneOf(table.actor, actorSchema.options)),
    check('changes_before', sql`json_valid(${table.before})`),
    check('changes_after', sql`json_valid(${table.after})`),
  ],
);

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    key: text('key').primaryKey(),
    requestHash: text('request_hash').notNull(),
    response: text('response', { mode: 'json' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index('idempotency_keys_expires_at').on(table.expiresAt),
    check('idempotency_keys_response', sql`json_valid(${table.response})`),
  ],
);

/**
 * Gives each title a whole-number key for its row in the search index. SQLite's
 * own row numbers will not do, because rebuilding `titles` may change them.
 */
export const titleSearchRows = sqliteTable(
  'title_search_rows',
  {
    rowNumber: integer('row_number').primaryKey(),
    titleId: text('title_id')
      .notNull()
      .references(() => titles.id),
  },
  (table) => [uniqueIndex('title_search_rows_title_id').on(table.titleId)],
);

/*
 * Signing in. None of these tables ever reaches `changes`, an export or a backup.
 */

export const passkeys = sqliteTable(
  'passkeys',
  {
    id: id(),
    name: text('name').notNull(),
    credentialId: text('credential_id').notNull(),
    /** Base64url, because D1 has no one way to return a blob. */
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull(),
    transports: text('transports', { mode: 'json' }).$type<string[]>().notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('passkeys_credential_id').on(table.credentialId),
    check('passkeys_counter', wholeNumber(table.counter, sql`>= 0`)),
    check('passkeys_transports', sql`json_valid(${table.transports})`),
  ],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: id(),
    tokenHash: text('token_hash').notNull(),
    passkeyId: text('passkey_id')
      .notNull()
      .references(() => passkeys.id),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('sessions_token_hash').on(table.tokenHash),
    index('sessions_passkey_id').on(table.passkeyId),
  ],
);

/** Only those answered with a good passkey, kept until they would have expired. */
export const usedChallenges = sqliteTable(
  'used_challenges',
  {
    challenge: text('challenge').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('used_challenges_expires_at').on(table.expiresAt)],
);

/** Kept for good, so that a token works once, whatever becomes of the passkey it enrolled. */
export const usedSetupTokens = sqliteTable('used_setup_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  createdAt: createdAt(),
});

/** One row at most, which the owner writes by hand to recover access (docs/recovering-access.md). */
export const setupReopenings = sqliteTable(
  'setup_reopenings',
  { id: id(), createdAt: createdAt() },
  (table) => [
    check('setup_reopenings_id', oneOf(table.id, ['reopened'])),
    check('setup_reopenings_created_at', wholeNumber(table.createdAt, sql`>= 0`)),
  ],
);

/**
 * Apps that the owner has let in. Their tokens are in KV, which can be a minute behind,
 * so a token is good only while its app has a row here. Removing the row ends the
 * connection at once, by hand too (docs/recovering-access.md).
 */
export const connectedApps = sqliteTable(
  'connected_apps',
  {
    id: id(),
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    redirectHost: text('redirect_host').notNull(),
    scopes: text('scopes', { mode: 'json' }).$type<Scope[]>().notNull(),
    /**
     * Of the refresh token given out last, which tells a copied token from one that KV does not
     * have yet. After a space comes the key of the MAC that each of them carries. A connection
     * from before they had one has the hash alone.
     */
    refreshTokenHash: text('refresh_token_hash'),
    /** Null until the app has collected its first tokens, which it can do once. */
    connectedAt: integer('connected_at', { mode: 'timestamp_ms' }),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ...timestamps(),
  },
  (table) => [
    check(
      'connected_apps_scopes',
      sql`json_valid(${table.scopes}) and json_type(${table.scopes}) = 'array'`,
    ),
    check('connected_apps_expires_at', wholeNumber(table.expiresAt, sql`>= 0`)),
  ],
);

/** One row at most: how many apps have registered themselves since `created_at`. */
export const recentRegistrations = sqliteTable(
  'recent_registrations',
  { id: id(), count: integer('count').notNull(), ...timestamps() },
  (table) => [check('recent_registrations_id', oneOf(table.id, ['recent']))],
);

/**
 * One row at most: what the owner has chosen in the app for the whole instance. A choice that
 * is null leaves it to the environment. What one device looks like stays on that device.
 */
export const preferences = sqliteTable(
  'preferences',
  { id: id(), timeZone: text('time_zone'), ...timestamps() },
  (table) => [check('preferences_id', oneOf(table.id, ['owner']))],
);

/**
 * One row at most: when the last weekly backup that passed its checks was taken. The weekly
 * run writes it, and the Worker, which cannot reach the backups, only reads it.
 */
export const backupRecords = sqliteTable(
  'backup_records',
  {
    id: id(),
    takenAt: integer('taken_at', { mode: 'timestamp_ms' }).notNull(),
    ...timestamps(),
  },
  (table) => [check('backup_records_id', oneOf(table.id, ['weekly']))],
);

/**
 * One row for each time that everything was deleted. The weekly run reads it, and then removes
 * the copies from before that time. A row for each, so that a second deletion does not put off
 * what the first one promised.
 */
export const deletions = sqliteTable('deletions', {
  id: id(),
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * One row for each kind of scheduled work: its last run, or the one that is under way.
 * It says how much was done and never on what.
 */
export const scheduledJobs = sqliteTable(
  'scheduled_jobs',
  {
    /** Not checked against a list, as each new job would then have to rebuild the table. */
    name: text('name').$type<JobName>().primaryKey(),
    /** New with every write, so that of two steps that start from the same row one goes on. */
    stepId: text('step_id').notNull(),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
    /** The last thing dealt with, after which the next step goes on. */
    position: text('position'),
    /** Steps begun since the position last moved, so more than one if a step got nowhere. */
    stepsBegun: integer('steps_begun').notNull(),
    done: integer('done').notNull(),
    failed: integer('failed').notNull(),
    errorCode: text('error_code').$type<JobErrorCode>(),
    ...timestamps(),
  },
  (table) => [
    check('scheduled_jobs_steps_begun', wholeNumber(table.stepsBegun, sql`>= 0`)),
    check('scheduled_jobs_done', wholeNumber(table.done, sql`>= 0`)),
    check('scheduled_jobs_failed', wholeNumber(table.failed, sql`>= 0`)),
  ],
);

/**
 * A file on its way to becoming the library, as far as it has come. It is no part of the library
 * until all of it is moved there at once, and then nothing of it is left here. Number 0 stands
 * for the file, and its kind says how far it is: that one stays for a day, without the file. The others hold the records of one list.
 */
export const importParts = sqliteTable(
  'import_parts',
  {
    importId: text('import_id').notNull(),
    number: integer('number').notNull(),
    kind: text('kind')
      .$type<ExportList | 'open' | 'closed' | 'checked' | 'moving' | 'done'>()
      .notNull(),
    /** Of the content. It comes before it, so that adding them up does not read what is long. */
    bytes: integer('bytes').notNull(),
    createdAt: createdAt(),
    content: text('content', { mode: 'json' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.importId, table.number] }),
    check('import_parts_number', wholeNumber(table.number, sql`>= 0`)),
    check('import_parts_bytes', wholeNumber(table.bytes, sql`>= 0`)),
    check('import_parts_content', sql`json_valid(${table.content})`),
  ],
);
