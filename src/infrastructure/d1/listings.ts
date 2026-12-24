import { and, count, desc, eq, gte, inArray, isNotNull, lte, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { type Library, type ListedStub, MAX_LABELS } from '#application/ports/library.ts';
import { pageSize, toPage } from '#application/ports/page.ts';
import { wordsIn } from '#domain/search-text.ts';
import { stubSchema } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import { stubColumns, titleColumns, valuesOf, viewingReactionColumns } from './columns.ts';
import { genres, stubs, stubTags, tags, titleGenres, titles, viewings } from './schema.ts';

/** Each word is quoted, so nothing that was typed can be read as FTS5 syntax. */
function searchExpression(text: string): string | null {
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

/** All but the text, which the callers place where it saves the most work. */
function matching(filter: StubFilter): SQL | undefined {
  const { statuses, kind, minRating, maxRating, genre, tag, language } = filter;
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
    wasWatched(filter),
  );
}

/** Reads viewings along the index on their date, so a page costs no more in a larger library. */
function stubsByNewestViewing(db: DrizzleD1Database, filter: StubFilter, after: SQL | undefined) {
  return (
    db
      .select({
        title: titleColumns,
        stub: stubColumns,
        lastWatchedOn: viewings.watchedOn,
        lastWatchedPrecision: viewings.datePrecision,
        ...viewingReactionColumns,
      })
      .from(viewings)
      // SQLite keeps to the order of a cross join, and would otherwise sort every stub.
      .crossJoin(stubs)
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
          matching(filter),
        ),
      )
      .orderBy(desc(viewings.watchedOn), desc(viewings.stubId))
  );
}

function stubsWithoutDate(db: DrizzleD1Database, filter: StubFilter, after: SQL | undefined) {
  return db
    .select({
      title: titleColumns,
      stub: stubColumns,
      lastWatchedOn: sql<null>`null`,
      lastWatchedPrecision: sql<'unknown'>`'unknown'`,
      ...viewingReactionColumns,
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
        after,
        hasWords(stubs.id, filter.text),
        matching(filter),
      ),
    )
    .orderBy(desc(stubs.id));
}

export function createListings(
  db: DrizzleD1Database,
): Pick<Library, 'listStubs' | 'listViewings' | 'countLabels'> {
  return {
    async listStubs(filter, page) {
      const { after } = page;
      const size = pageSize(page);
      const isAmongDated = !after || after.sortedBy !== null;

      const dated = isAmongDated
        ? await stubsByNewestViewing(
            db,
            filter,
            after &&
              sql`(${viewings.watchedOn}, ${viewings.stubId}) < (${after.sortedBy}, ${after.id})`,
          ).limit(size + 1)
        : [];
      const undated =
        dated.length <= size
          ? await stubsWithoutDate(
              db,
              filter,
              after && !isAmongDated ? sql`${stubs.id} < ${after.id}` : undefined,
            ).limit(size + 1 - dated.length)
          : [];

      const items = [...dated, ...undated].map(
        ({ title, stub, ...ofViewings }): ListedStub => ({
          title: titleSchema.parse(title),
          stub: stubSchema.parse(stub),
          ...ofViewings,
        }),
      );
      return toPage(items, size, ({ stub, lastWatchedOn }) => ({
        sortedBy: lastWatchedOn,
        id: stub.id,
      }));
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
