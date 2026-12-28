import { count, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { z } from 'zod';
import {
  type CheckedEntry,
  type Library,
  type LibraryEntry,
  MAX_NAME_MATCHES,
} from '#application/ports/library.ts';
import { holdsWords, nameKey, wordsIn } from '#domain/search-text.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import { stubColumns, titleColumns, valuesOf } from './columns.ts';
import { searchExpression } from './listings.ts';
import { stubs, suggestions, titles, viewings } from './schema.ts';

/** Reads whole entries in four statements, however many titles the query names. */
async function readEntries(db: DrizzleD1Database, titleIds: SQL): Promise<LibraryEntry[]> {
  const [titleRows, stubRows, viewingRows, suggestionRows] = await db.batch([
    db.select(titleColumns).from(titles).where(inArray(titles.id, titleIds)),
    db.select(stubColumns).from(stubs).where(inArray(stubs.titleId, titleIds)),
    db
      .select()
      .from(viewings)
      .where(inArray(viewings.stubId, sql`(select id from stubs where title_id in ${titleIds})`))
      .orderBy(viewings.id),
    db
      .select()
      .from(suggestions)
      .where(inArray(suggestions.titleId, titleIds))
      .orderBy(suggestions.id),
  ]);

  return titleRows.map((row) => {
    const stub = stubRows.find(({ titleId }) => titleId === row.id);
    return {
      title: titleSchema.parse(row),
      stub: stub ? stubSchema.parse(stub) : null,
      viewings: viewingRows
        .filter(({ stubId }) => stubId === stub?.id)
        .map((viewing) => viewingRecordSchema.parse(viewing)),
      suggestions: suggestionRows
        .filter(({ titleId }) => titleId === row.id)
        .map((suggestion) => suggestionSchema.parse(suggestion)),
    };
  });
}

const checkedTitleSchema = titleSchema.pick({
  id: true,
  kind: true,
  name: true,
  year: true,
  endYear: true,
  runtimeMinutes: true,
});
const checkedStubSchema = stubSchema.pick({ status: true, rating: true, reasons: true });
const answerSchema = suggestionSchema.pick({
  id: true,
  outcome: true,
  outcomeReason: true,
  updatedAt: true,
});

/** As `readEntries`, for a check: SQLite sums up the viewings, and no long text is read. */
async function readChecked(db: DrizzleD1Database, titleIds: SQL): Promise<CheckedEntry[]> {
  const [titleRows, stubRows, watchedRows, suggestionRows] = await db.batch([
    db
      .select({
        id: titles.id,
        kind: titles.kind,
        name: titles.name,
        year: titles.year,
        endYear: titles.endYear,
        runtimeMinutes: titles.runtimeMinutes,
      })
      .from(titles)
      .where(inArray(titles.id, titleIds)),
    db
      .select({
        titleId: stubs.titleId,
        status: stubs.status,
        rating: stubs.rating,
        reasons: stubs.reasons,
      })
      .from(stubs)
      .where(inArray(stubs.titleId, titleIds)),
    db
      .select({
        titleId: stubs.titleId,
        times: count(),
        seasons: sql<string>`json_group_array(distinct ${viewings.seasonNumber})`,
        lastOn: sql<string | null>`max(${viewings.watchedOn})`,
      })
      .from(stubs)
      .innerJoin(viewings, eq(viewings.stubId, stubs.id))
      .where(inArray(stubs.titleId, titleIds))
      .groupBy(stubs.titleId),
    db
      .select({
        titleId: suggestions.titleId,
        id: suggestions.id,
        outcome: suggestions.outcome,
        outcomeReason: suggestions.outcomeReason,
        updatedAt: suggestions.updatedAt,
      })
      .from(suggestions)
      .where(inArray(suggestions.titleId, titleIds))
      .orderBy(suggestions.id),
  ]);
  const stubOf = new Map(stubRows.map((row) => [row.titleId, checkedStubSchema.parse(row)]));
  const watchedOf = new Map(
    watchedRows.map(({ titleId, times, seasons, lastOn }) => {
      const numbers = z.array(z.number().nullable()).parse(JSON.parse(seasons));
      const sorted = numbers.flatMap((each) => each ?? []).sort((one, other) => one - other);
      return [titleId, { times, seasons: sorted, lastOn }];
    }),
  );
  const answersOf = Map.groupBy(suggestionRows, ({ titleId }) => titleId);
  return titleRows.map((row) => ({
    title: checkedTitleSchema.parse(row),
    stub: stubOf.get(row.id) ?? null,
    watched: watchedOf.get(row.id) ?? { times: 0, seasons: [], lastOn: null },
    suggestions: (answersOf.get(row.id) ?? []).map((each) => answerSchema.parse(each)),
  }));
}

type Candidate = {
  key: string;
  id: string;
  name: string;
  originalName: string | null;
  /** JSON, as this is read without Drizzle's columns. */
  alternativeNames: string;
};

/** Reads every title, which is only worth it for a name that the search index cannot hold. */
function findExact(db: DrizzleD1Database, names: readonly string[]): Promise<Candidate[]> {
  // As a name is written in JSON. Looking for that is far cheaper than reading every list.
  const wanted = [...new Set(names)].map((name) => [name, JSON.stringify(name)]);
  return db.all<Candidate>(sql`
    select wanted.value as key, titles.id, titles.name,
      titles.original_name as originalName, titles.alternative_names as alternativeNames
    from (
      select value ->> 0 as value, value ->> 1 as written from json_each(${JSON.stringify(wanted)})
    ) as wanted
    cross join titles on titles.id in (
      select id from titles as named
      where wanted.value in (named.name, named.original_name)
        or (
          instr(named.alternative_names, wanted.written) > 0
          and wanted.value in (select value from json_each(named.alternative_names))
        )
      order by id limit ${MAX_NAME_MATCHES + 1}
    )
  `);
}

type EntryReader = Pick<
  Library,
  | 'findEntries'
  | 'findEntryOfViewing'
  | 'findEntriesByExternalId'
  | 'matchNames'
  | 'findChecked'
  | 'matchChecked'
  | 'searchNames'
>;

/** Every name that a candidate goes by. */
function namesOf({ name, originalName, alternativeNames }: Omit<Candidate, 'key' | 'id'>) {
  const others = z.array(z.string()).parse(JSON.parse(alternativeNames));
  return [name, originalName ?? name, ...others];
}

/** For each name, the IDs of the titles that are called it. */
async function matchIds(db: DrizzleD1Database, names: readonly string[]) {
  const hasWords = (name: string) => wordsIn(name).length > 0;
  const phrases = new Map(
    names.filter(hasWords).map((name) => [nameKey(name), wordsIn(name).join(' ')] as const),
  );
  const wordless = names.filter((name) => !hasWords(name));
  // The index finds names that hold these words, the shortest names first. Whether the
  // words are the whole name is checked after.
  const candidates = await db.all<Candidate>(sql`
    select phrase.value ->> 0 as key, titles.id, titles.name,
      titles.original_name as originalName, titles.alternative_names as alternativeNames
    from json_each(${JSON.stringify([...phrases])}) as phrase
    cross join title_search_rows on title_search_rows.row_number in (
      select rowid from title_search
      where title_search match '{names alternative_names} : "' || (phrase.value ->> 1) || '"'
      order by rank limit ${MAX_NAME_MATCHES + 1}
    )
    cross join titles on titles.id = title_search_rows.title_id
  `);
  if (wordless.length > 0) candidates.push(...(await findExact(db, wordless)));
  const foundFor = (name: string) => {
    // Worked out once, and not for every candidate of every name.
    const wanted = nameKey(name);
    const found = candidates.filter(({ key }) => key === wanted);
    const ids = found
      .filter(({ key, name: main, originalName, alternativeNames }) =>
        namesOf({ name: main, originalName, alternativeNames }).map(nameKey).includes(key),
      )
      .map(({ id }) => id)
      .slice(0, MAX_NAME_MATCHES);
    return { ids, isCutShort: found.length > MAX_NAME_MATCHES };
  };

  return names.map(foundFor);
}

export function createEntryReader(db: DrizzleD1Database): EntryReader {
  /** The names matched, with what `read` gives of each title. */
  async function matched<Entry>(
    names: readonly string[],
    read: (titleIds: SQL) => Promise<Entry[]>,
    idOf: (entry: Entry) => string,
  ) {
    const matches = await matchIds(db, names);
    const ids = [...new Set(matches.flatMap((match) => match.ids))];
    const entries = ids.length > 0 ? await read(valuesOf(ids)) : [];
    return matches.map((match) => ({
      entries: entries.filter((entry) => match.ids.includes(idOf(entry))),
      isCutShort: match.isCutShort,
    }));
  }

  return {
    async findEntries(ids) {
      const entries = await readEntries(db, valuesOf(ids));
      return ids.map((id) => entries.find(({ title }) => title.id === id) ?? null);
    },

    async findEntryOfViewing(viewingId) {
      const titleIds = sql`(select title_id from stubs where id = (select stub_id from viewings where ${eq(sql`id`, viewingId)}))`;
      const [entry] = await readEntries(db, titleIds);
      return entry ?? null;
    },

    async findEntriesByExternalId(ids) {
      const titleIds = sql`(
        select title_id from json_each(${JSON.stringify(ids)}) as wanted
        join title_external_ids on provider = wanted.value ->> 'provider'
          and external_id = wanted.value ->> 'externalId'
      )`;
      const entries = await readEntries(db, titleIds);
      return ids.map(
        ({ provider, externalId }) =>
          entries.find(({ title }) =>
            title.externalIds.some(
              (own) => own.provider === provider && own.externalId === externalId,
            ),
          ) ?? null,
      );
    },

    matchNames: (names) =>
      matched(
        names,
        (ids) => readEntries(db, ids),
        ({ title }) => title.id,
      ),
    matchChecked: (names) =>
      matched(
        names,
        (ids) => readChecked(db, ids),
        ({ title }) => title.id,
      ),

    async findChecked(ids) {
      const entries = await readChecked(db, valuesOf(ids));
      return ids.map((id) => entries.find(({ title }) => title.id === id) ?? null);
    },

    async searchNames({ text, kind }, limit) {
      const words = searchExpression(text);
      if (words === null) return { entries: [], isCutShort: false };
      // The index takes all the other names as one text, so each is looked at after.
      const found = await db.all<Omit<Candidate, 'key'>>(sql`
        select titles.id, titles.name, titles.original_name as originalName,
          titles.alternative_names as alternativeNames
        from title_search
        cross join title_search_rows on title_search_rows.row_number = title_search.rowid
        cross join titles on titles.id = title_search_rows.title_id
        where title_search match ${`{names alternative_names} : (${words})`}
          and ${kind === undefined ? sql`true` : eq(sql`titles.kind`, kind)}
        order by rank, titles.id limit ${MAX_NAME_MATCHES + 1}
      `);
      const fitting = found.filter((row) => namesOf(row).some((name) => holdsWords(name, text)));
      const ids = fitting.slice(0, limit).map(({ id }) => id);
      const isCutShort = fitting.length > limit || found.length > MAX_NAME_MATCHES;
      if (ids.length === 0) return { entries: [], isCutShort };
      const [titleRows, stubRows] = await db.batch([
        db
          .select(titleColumns)
          .from(titles)
          .where(inArray(titles.id, valuesOf(ids))),
        db
          .select(stubColumns)
          .from(stubs)
          .where(inArray(stubs.titleId, valuesOf(ids))),
      ]);
      const entries = ids.flatMap((id) => {
        const title = titleRows.find((row) => row.id === id);
        const stub = stubRows.find(({ titleId }) => titleId === id);
        if (!title) return [];
        return { title: titleSchema.parse(title), stub: stub ? stubSchema.parse(stub) : null };
      });
      return { entries, isCutShort };
    },
  };
}
