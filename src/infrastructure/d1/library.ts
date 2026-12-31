import { and, eq, gt, inArray, or, type SQL, sql } from 'drizzle-orm';
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1';
import { z } from 'zod';
import { type Library, MAX_TITLES_READ, type WriteResult } from '#application/ports/library.ts';
import type { NewId } from '#application/ports/new-id.ts';
import {
  type Contested,
  checkedWrites,
  clashing,
  contestedBy,
  currentOf,
} from '#application/writes.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingRecordSchema } from '#domain/viewing.ts';
import { stubColumns, titleColumns, valuesOf } from './columns.ts';
import { createEntryReader } from './entries.ts';
import { emptiedSince } from './library-deletion.ts';
import { createListings } from './listings.ts';
import { SafeError, withSafeErrors } from './safe-errors.ts';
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
import { carryOut, claimKey, decide, forgetExpired } from './write-statements.ts';

const answersSchema = z.array(
  z.object({
    writeId: z.string(),
    contested: z.object({
      ids: z.array(z.string()),
      stubsOf: z.array(z.string()),
      hangingOn: z.array(z.string()),
      externalIds: z.array(z.object({ provider: z.string(), externalId: z.string() })),
    }),
  }),
);
/** What is stored for a request, which is enough to say again what became of each write. */
type Answers = z.infer<typeof answersSchema>;

const responseSchema = z.object({ answers: answersSchema, reply: z.string() });

/** The IDs of those writes of a stored request that have a row in the audit trail. */
const writesWhere = (condition: SQL) =>
  sql`(
    select json_group_array(distinct write_id) from changes where ${condition} and write_id in (
      select value ->> 'writeId' from json_each(idempotency_keys.response, '$.answers')
    )
  )`.mapWith((text: string) => z.array(z.string()).parse(JSON.parse(text)));

async function readContested(
  db: DrizzleD1Database,
  contested: readonly Contested[],
): Promise<LibraryRecord[]> {
  const ids = valuesOf(contested.flatMap((each) => each.ids));
  const hangingOn = contested.flatMap((each) => each.hangingOn);
  const stubsOf = contested.flatMap((each) => each.stubsOf);
  const externalIds = JSON.stringify(contested.flatMap((each) => each.externalIds));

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
      .where(
        or(inArray(stubs.id, ids), inArray(stubs.titleId, valuesOf([...stubsOf, ...hangingOn]))),
      ),
    db.select().from(viewings).where(inArray(viewings.id, ids)),
    db
      .select()
      .from(suggestions)
      .where(or(inArray(suggestions.id, ids), inArray(suggestions.titleId, valuesOf(hangingOn)))),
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

/** The answers are given again as they were, but with the records in question as they are now. */
async function resultsOf(
  db: DrizzleD1Database,
  answers: Answers,
  made: ReadonlySet<string>,
): Promise<WriteResult[]> {
  const refused = answers.filter(({ writeId }) => !made.has(writeId));
  const records =
    refused.length > 0
      ? await readContested(
          db,
          refused.map(({ contested }) => contested),
        )
      : [];
  return answers.map(({ writeId, contested }) =>
    made.has(writeId)
      ? { saved: true, writeId }
      : { saved: false, current: currentOf(contested, records) },
  );
}

export function createD1Library(d1: D1Database, newId: NewId): Library {
  const db = drizzle(d1);

  const findRepeat: Library['findRepeat'] = async ({ key, requestHash, createdAt }) => {
    const first = await db
      .select({
        requestHash: idempotencyKeys.requestHash,
        response: idempotencyKeys.response,
        // A write that was made has its rows in the audit trail, which are there for good.
        made: writesWhere(sql`true`),
        undone: writesWhere(sql`undone_at is not null`),
      })
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.key, key), gt(idempotencyKeys.expiresAt, createdAt)))
      .get();
    if (!first) return null;
    if (first.requestHash !== requestHash) return { outcome: 'key_reused' };
    const { answers, reply } = responseSchema.parse(first.response);
    const results = await resultsOf(db, answers, new Set(first.made));
    return { outcome: 'repeated', results, reply, undone: first.undone };
  };

  return withSafeErrors({
    ...createEntryReader(db),
    ...createListings(db),
    findRepeat,

    async listUnrecorded({ after, limit }) {
      // Both lookups for one title go by an index, and only so many titles are looked at.
      const rows = await db.all<{ titleId: string | null; through: string | null }>(sql`
        with read as (
          select id, source from titles where id > ${after ?? ''} order by id limit ${MAX_TITLES_READ}
        )
        select null as titleId, max(id) as through from read
        union all
        select * from (
          select id, null from read
          where instr('+' || source || '+', '+wikidata+') = 0
            and exists (
              select 1 from title_external_ids
              where title_id = read.id and +provider in ('imdb', 'tvmaze', 'wikidata')
            )
            and not exists (
              select 1 from changes
              where entity_id = read.id and entity = 'title' and undone_at is not null
                and instr('+' || (after ->> '$.source') || '+', '+wikidata+') > 0
            )
          order by id limit ${limit}
        )`);
      return {
        titleIds: rows.flatMap(({ titleId }) => titleId ?? []),
        through: rows.find(({ titleId }) => titleId === null)?.through ?? null,
      };
    },

    async save(unchecked, request, begunAt) {
      const writes = checkedWrites(unchecked, newId);
      const answers: Answers = writes.map((write) => ({
        writeId: write.writeId,
        contested: contestedBy(write),
      }));
      const claim = request && {
        key: request.key,
        response: JSON.stringify({ answers, reply: request.reply }),
      };
      const clashes = clashing(writes);
      const items = itemsIn(
        writes.filter((write) => !clashes.has(write)),
        newId,
      );
      const batch = [
        ...(request && claim
          ? [forgetExpired(d1, request), claimKey(d1, request, claim.response, begunAt)]
          : []),
        ...(items.audit.length > 0
          ? [decide(d1, items, { claim, ...(begunAt && { begunAt }) }), ...carryOut(d1, items)]
          : []),
      ];
      // Only two of them return a row: one for the key, and one for each change made.
      const done =
        batch.length > 0 ? await d1.batch<{ claimed?: string; writeId?: string }>(batch) : [];
      const rows = done.flatMap(({ results }) => results);
      const emptied = 'The library was emptied while the request was under way';
      if (request && !rows.some(({ claimed }) => claimed !== undefined)) {
        const repeat = await findRepeat(request);
        // Another request held the key a moment ago, so only one with a later clock can have freed
        // it, or a deletion of the whole library, which also leaves the key unclaimed.
        if (!repeat) throw new SafeError(`${emptied}, or its key expired`);
        return repeat;
      }
      // With no key, nothing made can be a lost race or a deletion. A second look tells them
      // apart, which costs a query only then.
      if (!request && begunAt && batch.length > 0 && rows.length === 0) {
        const since = await d1.prepare(emptiedSince).bind(begunAt.getTime()).all();
        if (since.results.length > 0) throw new SafeError(emptied);
      }
      const made = new Set(rows.flatMap(({ writeId }) => writeId ?? []));
      return { outcome: 'done', results: await resultsOf(db, answers, made) };
    },
  });
}
