import { eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { z } from 'zod';
import { type Library, type LibraryEntry, MAX_NAME_MATCHES } from '#application/ports/library.ts';
import { nameKey, wordsIn } from '#domain/search-text.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import { stubColumns, titleColumns, valuesOf } from './columns.ts';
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
  'findEntries' | 'findEntryOfViewing' | 'findEntriesByExternalId' | 'matchNames'
>;

export function createEntryReader(db: DrizzleD1Database): EntryReader {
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

    async matchNames(names) {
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
        const found = candidates.filter(({ key }) => key === nameKey(name));
        const ids = found
          .filter(({ key, name: main, originalName, alternativeNames }) =>
            [main, originalName ?? main, ...z.array(z.string()).parse(JSON.parse(alternativeNames))]
              .map(nameKey)
              .includes(key),
          )
          .map(({ id }) => id)
          .slice(0, MAX_NAME_MATCHES);
        return { ids, isCutShort: found.length > MAX_NAME_MATCHES };
      };

      const matches = names.map(foundFor);
      const ids = [...new Set(matches.flatMap((match) => match.ids))];
      const entries = ids.length > 0 ? await readEntries(db, valuesOf(ids)) : [];
      return matches.map((match) => ({
        entries: entries.filter(({ title }) => match.ids.includes(title.id)),
        isCutShort: match.isCutShort,
      }));
    },
  };
}
