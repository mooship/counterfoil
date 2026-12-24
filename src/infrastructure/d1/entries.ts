import { eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { Library, LibraryEntry } from '#application/ports/library.ts';
import { isSameName, wordsIn } from '#domain/search-text.ts';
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
      // The index finds names that contain these words. Whether they are the whole name is checked after.
      const phrases = names.flatMap((name) => {
        const words = wordsIn(name);
        return words.length > 0 ? `{names alternative_names} : "${words.join(' ')}"` : [];
      });
      const candidates = await db
        .select({
          id: titles.id,
          name: titles.name,
          originalName: titles.originalName,
          alternativeNames: titles.alternativeNames,
        })
        .from(titles)
        .where(
          inArray(
            titles.id,
            sql`(
              select title_id from json_each(${JSON.stringify(phrases)}) as phrase
              join title_search on title_search match phrase.value
              join title_search_rows on title_search_rows.row_number = title_search.rowid
            )`,
          ),
        );
      const idsByName = names.map((name) =>
        candidates
          .filter((title) =>
            [title.name, title.originalName ?? '', ...title.alternativeNames].some((own) =>
              isSameName(own, name),
            ),
          )
          .map(({ id }) => id),
      );
      const entries = await readEntries(db, valuesOf([...new Set(idsByName.flat())]));
      return idsByName.map((ids) => entries.filter(({ title }) => ids.includes(title.id)));
    },
  };
}
