import { getTableColumns } from 'drizzle-orm';
import type { NewId } from '#application/ports/new-id.ts';
import { type CheckedWrite, titlesDeletedBy } from '#application/writes.ts';
import { type Change, type ChangeEntity, recordIdOf } from '#domain/change.ts';
import { stubs, suggestions, tasteRules, titles, viewings } from './schema.ts';

export const tables = {
  title: titles,
  stub: stubs,
  viewing: viewings,
  suggestion: suggestions,
  taste_rule: tasteRules,
};

export const columnNames = (entity: ChangeEntity): string[] =>
  Object.values(getTableColumns(tables[entity])).map(({ name }) => name);

type Row = Record<string, unknown>;

/** `write` is the place of its write in the batch, and `change` the ID of its audit row. */
type Item = { write: number; change: string; id: string };

function toRow(entity: ChangeEntity, record: Readonly<Row> | null): Row | null {
  if (!record) return null;
  return Object.fromEntries(
    Object.entries(getTableColumns(tables[entity])).map(([key, column]) => {
      const value = record[key] ?? null;
      return [column.name, value === null ? null : column.mapToDriverValue(value)];
    }),
  );
}

/** One item for each value that `list` finds in a change to this kind of record. */
function itemsOf<Entity extends ChangeEntity, Value extends object>(
  writes: readonly CheckedWrite[],
  entity: Entity,
  list: (change: Extract<Change, { entity: Entity }>) => readonly Value[],
): (Item & Value)[] {
  return writes.flatMap(({ changes }, write) =>
    changes
      .filter((change): change is Extract<Change, { entity: Entity }> => change.entity === entity)
      .flatMap((change) =>
        list(change).map((value) => ({
          write,
          change: change.id,
          id: recordIdOf(change),
          ...value,
        })),
      ),
  );
}

/** What the statements read, as lists that each fit in one bound value. */
export function itemsIn(writes: readonly CheckedWrite[], newId: NewId) {
  const records = (entity: ChangeEntity) =>
    itemsOf(writes, entity, ({ before, after }) => [
      { before: toRow(entity, before), after: toRow(entity, after) },
    ]);
  const named = (names: readonly string[], createdAt: Date) =>
    names.map((name) => ({ name, nameId: newId(), at: createdAt.getTime() }));

  return {
    records: {
      title: records('title'),
      stub: records('stub'),
      viewing: records('viewing'),
      suggestion: records('suggestion'),
      taste_rule: records('taste_rule'),
    },
    audit: writes.flatMap(({ changes }, write) => {
      const writeId = newId();
      return changes.map((change) => ({
        ...change,
        write,
        writeId,
        entityId: recordIdOf(change),
        createdAt: change.createdAt.getTime(),
      }));
    }),
    /** `with` is everything in the same write, which may delete what hangs on the title. */
    deletedTitles: writes.flatMap((checked, write) =>
      titlesDeletedBy(checked).map((id) => ({ write, id, with: checked.changes.map(recordIdOf) })),
    ),
    undone: writes.flatMap(({ changes: [first], undoes }, write) =>
      undoes.map((id) => ({ write, change: first.id, id, at: first.createdAt.getTime() })),
    ),
    /** `keep` has the links each record is to have, to find those to remove, and `add` has them one by one. */
    links: {
      genres: {
        keep: itemsOf(writes, 'title', ({ after }) => [{ keep: after?.genres ?? [] }]),
        add: itemsOf(writes, 'title', ({ after, createdAt }) =>
          named(after?.genres ?? [], createdAt),
        ),
      },
      tags: {
        keep: itemsOf(writes, 'stub', ({ after }) => [{ keep: after?.tags ?? [] }]),
        add: itemsOf(writes, 'stub', ({ after, createdAt }) => named(after?.tags ?? [], createdAt)),
      },
      externalIds: {
        keep: itemsOf(writes, 'title', ({ after }) => [{ keep: after?.externalIds ?? [] }]),
        add: itemsOf(writes, 'title', ({ after, createdAt }) =>
          (after?.externalIds ?? []).map((own) => ({ ...own, at: createdAt.getTime() })),
        ),
      },
    },
  };
}

export type Items = ReturnType<typeof itemsIn>;
