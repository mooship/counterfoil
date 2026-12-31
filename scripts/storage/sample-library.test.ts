import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { addPart } from '#application/import/add-part.ts';
import { checkImport } from '#application/import/check-import.ts';
import { startImport } from '#application/import/start-import.ts';
import { exportLists } from '#domain/export-file.ts';
import { libraryExportSchema } from '#domain/library-export.ts';
import { importPartSchema } from '#domain/library-import.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { createTestIds, openD1Storage } from './storage-under-test.ts';

let database: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  database = await openD1Storage();
}, 30_000);
afterAll(() => database.close());

/** What the README tells a new contributor to import has to go in, whatever changes around it. */
test('the sample library can be imported into an empty one', async () => {
  const text = readFileSync('docs/sample-library.json', 'utf8');
  libraryExportSchema.parse(JSON.parse(text));
  const file = JSON.parse(text);
  const { titles, stubs, viewings, suggestions, tasteRules, changes, ...about } = file;
  const lists = { titles, stubs, viewings, suggestions, tasteRules, changes };
  const counts = Object.fromEntries(exportLists.map((list) => [list, lists[list].length]));
  for (const list of ['titles', 'stubs', 'viewings'] as const) {
    expect(counts[list], list).toBeGreaterThan(0);
  }

  const now = () => new Date('2026-12-31T12:00:00.000Z');
  const imports = createD1LibraryImport(database.d1, createTestIds());
  const ports = { imports, newId: createTestIds(), now };
  const started = await startImport(ports, { about, counts });
  if (!started.ok) throw new Error(started.code);
  const filled = exportLists.filter((list) => lists[list].length > 0);
  for (const [index, list] of filled.entries()) {
    const part = { id: started.id, number: index + 1, list, records: lists[list] };
    expect(await addPart(ports, importPartSchema.parse(part))).toBeUndefined();
  }
  expect(await checkImport(ports, started.id)).toMatchObject({ ok: true });
  expect(await imports.move(started.id, now())).toBe(true);
});
