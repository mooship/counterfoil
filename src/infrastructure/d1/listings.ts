import { and, count, desc, eq, gte, inArray, isNotNull, lte, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { type Library, type ListedStub, MAX_LABELS } from '#application/ports/library.ts';
import { pageSize, toPage } from '#application/ports/page.ts';
import { NEVER_ANSWERED } from '#application/ports/seasons.ts';
import { isWatchlist } from '#domain/order-watchlist.ts';
import type { Cursor } from '#domain/page.ts';
import { wordsIn } from '#domain/search-text.ts';
import { stubSchema } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { foldedLetters, nameSortKey, SIGNS, type StubOrder, sortedBy } from '#domain/stub-order.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import type { DatePrecision } from '#domain/viewing-date.ts';
import { MAX_DATED_PLACE, positionOf, WATCHLIST_STEP } from '#domain/watchlist-place.ts';
import { localDateIn, stubColumns, titleColumns, valuesOf } from './columns.ts';
import { genres, stubs, stubTags, tags, titleGenres, titles, viewings } from './schema.ts';

/** Each word is quoted, so nothing that was typed can be read as FTS5 syntax. */
export function searchExpression(text: string): string | null {
  const words = wordsIn(text).map((word) => `"${word}"`);
  return words.length > 0 ? `${words.join(' ')}*` : null;
}

/** Takes the column a query starts from, so that a search reads what it finds and not the whole library. */
function hasWords(stubId: AnySQLiteColumn, text: string | undefined): SQL | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const expression = searchExpression(text);
  if (expression === null) return sql`false`;
  return sql`${stubId} in (
    select found.id from title_search
    join title_search_rows on title_search_rows.row_number = title_search.rowid
    join stubs as found on found.title_id = title_search_rows.title_id
    where title_search match ${expression}
  )`;
}

function wasWatched({ watchedFrom, watchedTo }: StubFilter): SQL | undefined {
  if (watchedFrom === undefined && watchedTo === undefined) return undefined;
  // Dates are ISO text, so every one of them sorts between these two.
  return sql`exists (
    select 1 from viewings as dated where dated.stub_id = ${stubs.id}
    and dated.watched_on between ${watchedFrom ?? '0'} and ${watchedTo ?? 'z'}
  )`;
}

/** The rule of being up to date in `seasonProgress`, which a test holds this against. */
function upToDate(today: string): SQL {
  const year = Number(today.slice(0, 4));
  const dayOf = (season: SQL) => sql`coalesce(
    ${localDateIn(sql`stubs.local_season_dates`, sql`${season}.number`)}, ${season}.premiered_on
  )`;
  const day = dayOf(sql`season`);
  /** A season without a date is out once a later one is. */
  const isOut = sql`(${day} <= ${today} or (${day} is null and exists (
    select 1 from seasons as later where later.title_id = season.title_id
    and later.number > season.number and ${dayOf(sql`later`)} <= ${today}
  )))`;
  const ownSeason = sql`select 1 from seasons as season
    where season.title_id = stubs.title_id and season.number > 0`;
  const hasEnded = sql`(
    (coalesce(titles.end_year <= ${year}, 0) or coalesce(refresh.end_year <= ${year}, 0))
    and not exists (${ownSeason} and not coalesce(${isOut}, 0))
  )`;
  return sql`(
    stubs.status = 'watching' and titles.kind = 'series'
    and exists (
      select 1 from season_refreshes as refresh
      cross join title_external_ids as link on link.provider = refresh.provider
        and link.external_id = refresh.external_id and link.title_id = refresh.title_id
      where refresh.title_id = stubs.title_id and refresh.created_at <> ${NEVER_ANSWERED}
        and not ${hasEnded}
    )
    and exists (${ownSeason} and ${day} <= ${today})
    and not exists (${ownSeason} and ${isOut} and not exists (
      select 1 from viewings as finished where finished.stub_id = stubs.id
      and finished.season_number = season.number and finished.completed
    ))
  )`;
}

/**
 * Little of any library is being watched or paused, and only a series that is being watched can
 * be up to date. So a list of those starts from the index on the status, and sorts what it finds.
 */
const startsFromStatus = ({ isUpToDate, statuses }: StubFilter) =>
  isUpToDate === true ||
  (statuses?.every((status) => status === 'watching' || status === 'paused') ?? false);

/** All but the text, which the callers place where it saves the most work. */
function matching(filter: StubFilter, today: string): SQL | undefined {
  const { statuses, kind, minRating, maxRating, genre, tag, reason, language, isUpToDate } = filter;
  return and(
    statuses && inArray(stubs.status, valuesOf(statuses)),
    kind && eq(titles.kind, kind),
    minRating === undefined ? undefined : gte(stubs.rating, minRating),
    maxRating === undefined ? undefined : lte(stubs.rating, maxRating),
    language === undefined ? undefined : eq(titles.originalLanguage, language),
    genre === undefined
      ? undefined
      : sql`exists (
          select 1 from title_genres join genres on genres.id = title_genres.genre_id
          where title_genres.title_id = ${titles.id} and genres.name = ${genre}
        )`,
    tag === undefined
      ? undefined
      : sql`exists (
          select 1 from stub_tags join tags on tags.id = stub_tags.tag_id
          where stub_tags.stub_id = ${stubs.id} and tags.name = ${tag}
        )`,
    reason === undefined
      ? undefined
      : sql`exists (select 1 from json_each(stubs.reasons) where value = ${reason})`,
    wasWatched(filter),
    // Said apart from the rule below, as SQLite takes no index from inside that.
    filter.isUpToDate === true ? eq(stubs.status, 'watching') : undefined,
    isUpToDate === undefined
      ? undefined
      : sql`${upToDate(today)} = ${isUpToDate ? sql`1` : sql`0`}`,
  );
}

/**
 * Reads viewings along the index on their date, so a page costs no more in a larger library.
 * A list of what is being watched or paused starts from the stubs instead, as above.
 */
function stubsByNewestViewing(
  db: DrizzleD1Database,
  filter: StubFilter,
  today: string,
  after: SQL | undefined,
) {
  const selected = db.select({
    title: titleColumns,
    stub: stubColumns,
    lastWatchedOn: viewings.watchedOn,
    lastWatchedPrecision: viewings.datePrecision,
    isUpToDate: upToDate(today).mapWith(Boolean),
  });
  // SQLite keeps to the order of a cross join, and would otherwise sort every stub.
  const joined = startsFromStatus(filter)
    ? selected.from(stubs).crossJoin(viewings)
    : selected.from(viewings).crossJoin(stubs);
  return joined
    .crossJoin(titles)
    .where(
      and(
        eq(stubs.id, viewings.stubId),
        eq(titles.id, stubs.titleId),
        isNotNull(viewings.watchedOn),
        sql`not exists (
          select 1 from viewings as newer where newer.stub_id = ${viewings.stubId}
          and (newer.watched_on, newer.id) > (${viewings.watchedOn}, ${viewings.id})
        )`,
        after,
        hasWords(viewings.stubId, filter.text),
        matching(filter, today),
      ),
    )
    .orderBy(desc(viewings.watchedOn), desc(viewings.stubId));
}

function stubsWithoutDate(
  db: DrizzleD1Database,
  filter: StubFilter,
  today: string,
  after: string | undefined,
) {
  // With the plus sign SQLite does not read every stub in the order of its ID.
  const id = startsFromStatus(filter) ? sql`+${stubs.id}` : sql`${stubs.id}`;
  return db
    .select({
      title: titleColumns,
      stub: stubColumns,
      lastWatchedOn: sql<null>`null`,
      lastWatchedPrecision: sql<'unknown'>`'unknown'`,
      isUpToDate: upToDate(today).mapWith(Boolean),
    })
    .from(stubs)
    .crossJoin(titles)
    .where(
      and(
        eq(titles.id, stubs.titleId),
        sql`not exists (
          select 1 from viewings where viewings.stub_id = ${stubs.id}
          and viewings.watched_on is not null
        )`,
        after === undefined ? undefined : sql`${id} < ${after}`,
        hasWords(stubs.id, filter.text),
        matching(filter, today),
      ),
    )
    .orderBy(desc(id));
}

/** By newest viewing, and then those without a date: two queries, joined where a page ends. */
async function stubsAsTheyStand(
  db: DrizzleD1Database,
  filter: StubFilter,
  today: string,
  after: Cursor | undefined,
  limit: number,
) {
  const isAmongDated = !after || after.sortedBy !== null;
  const dated = isAmongDated
    ? await stubsByNewestViewing(
        db,
        filter,
        today,
        after &&
          sql`(${viewings.watchedOn}, ${viewings.stubId}) < (${after.sortedBy}, ${after.id})`,
      ).limit(limit)
    : [];
  if (dated.length >= limit) return dated;
  const undated = await stubsWithoutDate(
    db,
    filter,
    today,
    after && !isAmongDated ? after.id : undefined,
  ).limit(limit - dated.length);
  return [...dated, ...undated];
}

const ranked = (folded: SQL) =>
  sql`case when ${folded} glob '[a-z]*' then '0' else '1' end || ${folded}`;

/** How much of a name is a leading article and its space, as `nameSortKey` has it. */
const articleLength = sql`case
  when lower(${titles.name}) glob 'the *' then 4
  when not (lower(coalesce(${titles.originalLanguage}, '')) in ('en', 'english')
    or lower(coalesce(${titles.originalLanguage}, '')) glob 'en-*') then 0
  when lower(${titles.name}) glob 'an *' then 3
  when lower(${titles.name}) glob 'a *' then 2
  else 0
end`;

/**
 * The name without its article, or all of it where only signs would be left. It and the name it is
 * cut from are used several times over, so each is materialised, to be worked out once.
 */
const sortedName = sql`(
  with cut(rest) as materialized (
    select ltrim(substr(${titles.name}, coalesce(${articleLength}, 0) + 1), ' ')
  )
  select case when trim(rest, ${SIGNS}) = '' then ${titles.name} else rest end from cut
)`;

/**
 * A name as `nameSortKey` has it, which a test holds this against. Most names are plain
 * ASCII, which `lower` folds. Any other is spelt again letter by letter, by the same table.
 */
const nameKeyInSql = sql`(
  with recursive
    named(sorted) as materialized (select ${sortedName}),
    spelt(at, folded) as (
      values (1, '')
      union all
      select at + 1, folded || coalesce(
        nullif(substr(${foldedLetters.to},
          instr(${foldedLetters.from}, substr(sorted, at, 1)), 1), ''),
        lower(substr(sorted, at, 1))
      )
      from spelt, named where at <= length(sorted)
    )
  select case when sorted not glob '*[^ -~]*'
    then ${ranked(sql`lower(sorted)`)}
    else (select ${ranked(sql`folded`)} from spelt order by at desc limit 1)
  end
  from named
)`;

/**
 * Joins the newest dated viewing of each stub, which is then found once for every row,
 * however often the query speaks of it.
 */
const isNewestViewing = sql`${viewings.id} = (
  select newest.id from viewings as newest
  where newest.stub_id = ${stubs.id} and newest.watched_on is not null
  order by newest.watched_on desc, newest.id desc limit 1
)`;

/**
 * A list in a chosen order, by the whole library. No index holds names as they are sorted,
 * so it reads all that fits and sorts that. The cursor's name is read here, by its stub.
 */
async function sortedStubs(
  db: DrizzleD1Database,
  filter: StubFilter,
  today: string,
  order: StubOrder,
  after: Cursor | undefined,
  limit: number,
) {
  const sorted = {
    latest: sql`coalesce(${viewings.watchedOn}, ${stubs.rating})`,
    rating: sql`${stubs.rating}`,
    name: sql`null`,
  }[order];
  const [last] = after
    ? await db
        .select({ name: titles.name, originalLanguage: titles.originalLanguage })
        .from(stubs)
        .innerJoin(titles, eq(titles.id, stubs.titleId))
        .where(eq(stubs.id, after.id))
    : [];
  // Without its name, as when the stub has gone, its whole group is listed again.
  const tied = last
    ? sql`(${nameKeyInSql}, ${stubs.id}) > (${nameSortKey(last)}, ${after?.id})`
    : sql`true`;
  const following =
    after &&
    sql`(
      ${sorted} < ${after.sortedBy}
      or (${after.sortedBy} is not null and ${sorted} is null)
      or (${sorted} is ${after.sortedBy} and ${tied})
    )`;

  return db
    .select({
      title: titleColumns,
      stub: stubColumns,
      lastWatchedOn: viewings.watchedOn,
      lastWatchedPrecision: sql<DatePrecision>`coalesce(${viewings.datePrecision}, 'unknown')`,
      isUpToDate: upToDate(today).mapWith(Boolean),
    })
    .from(stubs)
    .crossJoin(titles)
    .leftJoin(viewings, isNewestViewing)
    .where(
      and(
        eq(titles.id, stubs.titleId),
        following,
        hasWords(stubs.id, filter.text),
        matching(filter, today),
      ),
    )
    .orderBy(sql`${sorted} desc`, nameKeyInSql, stubs.id)
    .limit(limit);
}

/** As `positionOf`, which a test holds this against. */
const position = sql<number>`coalesce(${stubs.watchlistPosition}, min(${stubs.createdAt} * ${sql.raw(String(WATCHLIST_STEP))}, ${sql.raw(String(MAX_DATED_PLACE))}))`;

/**
 * The watchlist, which starts from the index on the status and sorts what it finds, as little
 * of a library is only waiting.
 */
async function wantedStubs(
  db: DrizzleD1Database,
  filter: StubFilter,
  today: string,
  after: Cursor | undefined,
  limit: number,
) {
  // A cursor of a list by date, from before this order, begins again at the top.
  const last = typeof after?.sortedBy === 'number' ? after : undefined;
  return db
    .select({
      title: titleColumns,
      stub: stubColumns,
      lastWatchedOn: viewings.watchedOn,
      lastWatchedPrecision: sql<DatePrecision>`coalesce(${viewings.datePrecision}, 'unknown')`,
      isUpToDate: upToDate(today).mapWith(Boolean),
    })
    .from(stubs)
    .crossJoin(titles)
    .leftJoin(viewings, isNewestViewing)
    .where(
      and(
        eq(stubs.status, 'want'),
        eq(titles.id, stubs.titleId),
        last && sql`(${position}, ${stubs.id}) > (${last.sortedBy}, ${last.id})`,
        hasWords(stubs.id, filter.text),
        matching(filter, today),
      ),
    )
    .orderBy(position, stubs.id)
    .limit(limit);
}

/** A row as the port has it, checked against what a title and a stub may be. */
const listed = ({
  title,
  stub,
  ...rest
}: Awaited<ReturnType<typeof sortedStubs>>[number]): ListedStub => ({
  title: titleSchema.parse(title),
  stub: stubSchema.parse(stub),
  ...rest,
});

export function createListings(
  db: DrizzleD1Database,
): Pick<Library, 'listStubs' | 'findListed' | 'listWatchlist' | 'listViewings' | 'countLabels'> {
  return {
    async findListed(titleId, today) {
      const [row] = await db
        .select({
          title: titleColumns,
          stub: stubColumns,
          lastWatchedOn: viewings.watchedOn,
          lastWatchedPrecision: sql<DatePrecision>`coalesce(${viewings.datePrecision}, 'unknown')`,
          isUpToDate: upToDate(today).mapWith(Boolean),
        })
        .from(stubs)
        .crossJoin(titles)
        .leftJoin(viewings, isNewestViewing)
        .where(and(eq(stubs.titleId, titleId), eq(titles.id, stubs.titleId)));
      return row ? listed(row) : null;
    },

    async listWatchlist() {
      return db
        .select({ titleId: stubs.titleId, stubId: stubs.id, position })
        .from(stubs)
        .where(eq(stubs.status, 'want'))
        .orderBy(position, stubs.id);
    },

    async listStubs(filter, page, today) {
      const { after, order } = page;
      const size = pageSize(page);
      const isOwnOrder = !order && isWatchlist(filter);
      let rows: Awaited<ReturnType<typeof sortedStubs>>;
      if (order) rows = await sortedStubs(db, filter, today, order, after, size + 1);
      else if (isOwnOrder) rows = await wantedStubs(db, filter, today, after, size + 1);
      else rows = await stubsAsTheyStand(db, filter, today, after, size + 1);
      const items = rows.map(listed);
      return toPage(items, size, ({ stub, lastWatchedOn }) => {
        const { id, rating } = stub;
        if (isOwnOrder) return { sortedBy: positionOf(stub), id };
        return { sortedBy: order ? sortedBy(order, { rating, lastWatchedOn }) : lastWatchedOn, id };
      });
    },

    async countLabels() {
      // All of them have to be read to be counted, so an index would spare nothing.
      const byUse = (name: AnySQLiteColumn) => [desc(count()), name];
      const [genreRows, tagRows, languageRows] = await db.batch([
        db
          .select({ name: genres.name, titles: count() })
          .from(stubs)
          .innerJoin(titleGenres, eq(titleGenres.titleId, stubs.titleId))
          .innerJoin(genres, eq(genres.id, titleGenres.genreId))
          .groupBy(genres.id)
          .orderBy(...byUse(genres.name))
          .limit(MAX_LABELS),
        db
          .select({ name: tags.name, titles: count() })
          .from(stubTags)
          .innerJoin(tags, eq(tags.id, stubTags.tagId))
          .groupBy(tags.id)
          .orderBy(...byUse(tags.name))
          .limit(MAX_LABELS),
        db
          .select({ name: sql<string>`${titles.originalLanguage}`.as('name'), titles: count() })
          .from(stubs)
          .innerJoin(titles, eq(titles.id, stubs.titleId))
          .where(isNotNull(titles.originalLanguage))
          .groupBy(titles.originalLanguage)
          .orderBy(...byUse(titles.originalLanguage))
          .limit(MAX_LABELS),
      ]);
      return { genres: genreRows, tags: tagRows, languages: languageRows };
    },

    async listViewings(page) {
      const { after } = page;
      const size = pageSize(page);
      const rows = await db
        .select({ title: titleColumns, viewing: viewings })
        .from(viewings)
        .crossJoin(stubs)
        .crossJoin(titles)
        .where(
          and(
            eq(stubs.id, viewings.stubId),
            eq(titles.id, stubs.titleId),
            isNotNull(viewings.watchedOn),
            after &&
              sql`(${viewings.watchedOn}, ${viewings.id}) < (${after.sortedBy}, ${after.id})`,
          ),
        )
        .orderBy(desc(viewings.watchedOn), desc(viewings.id))
        .limit(size + 1);
      const items = rows.map(({ title, viewing }) => ({
        title: titleSchema.parse(title),
        viewing: viewingRecordSchema.parse(viewing),
      }));
      return toPage(items, size, ({ viewing }) => ({
        sortedBy: viewing.watchedOn,
        id: viewing.id,
      }));
    },
  };
}
