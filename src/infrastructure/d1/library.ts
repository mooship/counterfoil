import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1';
import type {
  Library,
  LibraryRecord,
  StoredResponse,
  WriteResult,
} from '#application/ports/library.ts';
import type { NewId } from '#application/ports/new-id.ts';
import {
  type CheckedWrite,
  checkedWrites,
  recordIn,
  refusal,
  titlesDeletedBy,
} from '#application/writes.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import { stubColumns, titleColumns, valuesOf } from './columns.ts';
import { createEntryReader } from './entries.ts';
import { createListings } from './listings.ts';
import {
  idempotencyKeys,
  stubs,
  suggestions,
  tasteRules,
  titleExternalIds,
  titles,
  viewings,
} from './schema.ts';
import { itemsIn } from './write-items.ts';
import { carryOut, decide, forgetExpired, store } from './write-statements.ts';

/** Reads whatever now stands where these writes wanted theirs to be. */
async function readContested(
  db: DrizzleD1Database,
  writes: readonly CheckedWrite[],
): Promise<LibraryRecord[]> {
  const wanted = writes
    .flatMap(({ changes }) => changes)
    .flatMap((change) => [recordIn(change, 'before'), recordIn(change, 'after')])
    .filter((record) => record !== null);
  const ids = valuesOf(wanted.map(({ record }) => record.id));
  const deletedTitleIds = writes.flatMap(titlesDeletedBy);
  const titleIds = valuesOf([
    ...deletedTitleIds,
    ...wanted.flatMap(({ entity, record }) => (entity === 'stub' ? record.titleId : [])),
  ]);
  const externalIds = JSON.stringify(
    wanted.flatMap(({ entity, record }) => (entity === 'title' ? record.externalIds : [])),
  );

  const [titleRows, stubRows, viewingRows, suggestionRows, ruleRows] = await db.batch([
    db
      .select(titleColumns)
      .from(titles)
      .where(
        or(
          inArray(titles.id, ids),
          sql`${titles.id} in (
            select ${titleExternalIds.titleId} from json_each(${externalIds}) as wanted
            join ${titleExternalIds} on provider = wanted.value ->> 'provider'
              and external_id = wanted.value ->> 'externalId'
          )`,
        ),
      ),
    db
      .select(stubColumns)
      .from(stubs)
      .where(or(inArray(stubs.id, ids), inArray(stubs.titleId, titleIds))),
    db.select().from(viewings).where(inArray(viewings.id, ids)),
    db
      .select()
      .from(suggestions)
      .where(
        or(inArray(suggestions.id, ids), inArray(suggestions.titleId, valuesOf(deletedTitleIds))),
      )
      .orderBy(suggestions.id),
    db.select().from(tasteRules).where(inArray(tasteRules.id, ids)),
  ]);
  return [
    ...titleRows.map((row) => ({ entity: 'title', record: titleSchema.parse(row) }) as const),
    ...stubRows.map((row) => ({ entity: 'stub', record: stubSchema.parse(row) }) as const),
    ...viewingRows.map(
      (row) => ({ entity: 'viewing', record: viewingRecordSchema.parse(row) }) as const,
    ),
    ...suggestionRows.map(
      (row) => ({ entity: 'suggestion', record: suggestionSchema.parse(row) }) as const,
    ),
    ...ruleRows.map(
      (row) => ({ entity: 'taste_rule', record: tasteRuleSchema.parse(row) }) as const,
    ),
  ];
}

export function createD1Library(d1: D1Database, newId: NewId): Library {
  const db = drizzle(d1);

  async function findResponse(key: string, now: Date): Promise<StoredResponse | null> {
    const row = await db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.key, key), gt(idempotencyKeys.expiresAt, now)))
      .get();
    return row ?? null;
  }

  return {
    ...createEntryReader(db),
    ...createListings(db),
    findResponse,

    async save(unchecked, response) {
      const writes = checkedWrites(unchecked);
      const items = itemsIn(writes, newId);
      const batch = [
        ...(response ? [forgetExpired(d1, response)] : []),
        ...(writes.length > 0 ? [decide(d1, items, response?.key)] : []),
        ...carryOut(d1, items),
        ...(response ? [store(d1, items, response)] : []),
      ];
      if (batch.length === 0) return { outcome: 'done', results: [] };

      // Only two of them return a row: `id` for each change made, and `key` for the response stored.
      const answers = await d1.batch<{ id?: string; key?: string }>(batch);
      const rows = answers.flatMap((answer) => answer.results);
      const made = new Set(rows.flatMap(({ id }) => id ?? []));
      const wasStored = rows.some(({ key }) => key !== undefined);

      if (response && !wasStored && made.size === 0) {
        const stored = await findResponse(response.key, response.createdAt);
        if (stored) return { outcome: 'answered_before', stored };
      }

      const refused = new Set(
        writes.filter(({ changes }) => !changes.every(({ id }) => made.has(id))),
      );
      const contested = refused.size > 0 ? await readContested(db, [...refused]) : [];
      const results = writes.map(
        (write): WriteResult => (refused.has(write) ? refusal(write, contested) : { saved: true }),
      );
      return { outcome: 'done', results };
    },
  };
}
