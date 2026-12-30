import { getTableColumns } from 'drizzle-orm';
import type { NewId } from '#application/ports/new-id.ts';
import { type CheckedWrite, type Expectations, expectationsOf } from '#application/writes.ts';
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

type Item = { writeId: string; id: string };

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
  return writes.flatMap(({ writeId, changes }) =>
    changes
      .filter((change): change is Extract<Change, { entity: Entity }> => change.entity === entity)
      .flatMap((change) =>
        list(change).map((value) => ({
          writeId,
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
  const expected = <Value extends object>(list: (from: Expectations) => readonly Value[]) =>
    writes.flatMap((write) =>
      list(expectationsOf(write)).map((value) => ({ writeId: write.writeId, ...value })),
    );
  const withoutOthers = (which: 'deleted' | 'otherKind') =>
    expected((from) => from[which].map((id) => ({ id, own: from.own })));

  return {
    records: {
      title: records('title'),
      stub: records('stub'),
      viewing: records('viewing'),
      suggestion: records('suggestion'),
      taste_rule: records('taste_rule'),
    },
    audit: writes.flatMap(({ writeId, changes }) =>
      changes.map((change) => ({
        ...change,
        writeId,
        entityId: recordIdOf(change),
        createdAt: change.createdAt.getTime(),
      })),
    ),
    expected: {
      existing: expected(({ existing }) => existing.map((id) => ({ id }))),
      deleted: withoutOthers('deleted'),
      otherKind: withoutOthers('otherKind'),
      viewed: expected(({ viewed }) =>
        viewed.map(({ titleId, hasSeason }) => ({
          id: titleId,
          kind: hasSeason ? 'series' : 'film',
        })),
      ),
    },
    unreordered: writes.flatMap(({ writeId, unlessReordered }) =>
      unlessReordered ? [{ writeId, ...unlessReordered }] : [],
    ),
    undone: writes.flatMap(({ writeId, changes: [first], undoes }) =>
      undoes.map((id) => ({ writeId, id, at: first.createdAt.getTime() })),
    ),
    /**
     * `had` and `keep` are the links of each record before and after, to find those
     * that have changed and those to remove, and `add` has the latter one by one.
     */
    links: {
      genres: {
        records: itemsOf(writes, 'title', ({ before, after }) => [
          { had: before?.genres ?? [], keep: after?.genres ?? [] },
        ]),
        add: itemsOf(writes, 'title', ({ after, createdAt }) =>
          named(after?.genres ?? [], createdAt),
        ),
      },
      tags: {
        records: itemsOf(writes, 'stub', ({ after }) => [{ keep: after?.tags ?? [] }]),
        add: itemsOf(writes, 'stub', ({ after, createdAt }) => named(after?.tags ?? [], createdAt)),
      },
      externalIds: {
        records: itemsOf(writes, 'title', ({ before, after }) => [
          { had: before?.externalIds ?? [], keep: after?.externalIds ?? [] },
        ]),
        add: itemsOf(writes, 'title', ({ after, createdAt }) =>
          (after?.externalIds ?? []).map((own) => ({ ...own, at: createdAt.getTime() })),
        ),
      },
    },
  };
}

export type Items = ReturnType<typeof itemsIn>;
