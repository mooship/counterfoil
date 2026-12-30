import { z } from 'zod';
import { changeSchema } from './change.ts';
import { EXPORT_FORMAT, type ExportList } from './export-file.ts';
import { losesFields } from './loses-fields.ts';
import { MAX_FILED_PLACE } from './order-watchlist.ts';
import { preferencesSchema } from './preferences.ts';
import { idSchema, timestampSchema } from './record.ts';
import { seasonSchema } from './season.ts';
import { stubSchema } from './stub.ts';
import { suggestionSchema } from './suggestion.ts';
import { tasteRuleSchema } from './taste-rule.ts';
import { externalIdSchema, titleSchema } from './title.ts';
import { viewingRecordSchema } from './viewing.ts';

/** `library` is everything as JSON, and `viewings` a table for a spreadsheet. */
export const exportKindSchema = z.enum(['library', 'viewings']);
export type ExportKind = z.infer<typeof exportKindSchema>;

/**
 * One more with every change to the shape of the file, be it one new field in a record. Readers
 * refuse what they do not know, so that an import never drops anything unsaid.
 */
export const EXPORT_VERSION = 4;

/**
 * Version 1 had no `ratedAfterSeason` on a stub, which is read as not known, versions 1 and 2
 * had no `reasons` on stubs and viewings, and versions 1 to 3 had no `localSeasonDates` on a
 * stub. Both lists are read as empty. Versions 1 to 3 had no `watchlistPosition` either, so what
 * is waiting comes in the order it was added, the oldest first.
 */
const READ_VERSIONS = [1, 2, 3, EXPORT_VERSION] as const;

const writtenSchema = z.object({ createdAt: timestampSchema, updatedAt: timestampSchema });

/*
 * What follows bounds what the records themselves leave open, so that no file can hold a value
 * that the library cannot take. Each limit is more than the app itself can have stored.
 */

/** A run that looks for new seasons brings a hundred at most, and keeps those from before. */
const MAX_SEASONS = 2_000;

/** One more with each write to a stub, of which the free plan has a hundred thousand in a day. */
const MAX_STUB_VERSION = 1_000_000_000;

/** An app's address stands in the document it publishes, which may be five kilobytes long. */
const MAX_CLIENT_ID_LENGTH = 5_120;

/** Which catalogue record the seasons of a series came from: one that the title was linked to. */
const seasonsFromSchema = writtenSchema.extend({
  ...externalIdSchema.shape,
  endYear: z.int().min(0).nullable(),
  // Not in a file of version 1, which leaves it as not known.
  answeredAt: timestampSchema.nullable().default(null),
});

const isPossibleStub = (stub: { version: number; watchlistPosition: number | null } | null) =>
  !stub ||
  (stub.version <= MAX_STUB_VERSION && Math.abs(stub.watchlistPosition ?? 0) <= MAX_FILED_PLACE);

/** What the file says of itself, before its lists. */
export const exportAboutSchema = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(READ_VERSIONS),
  exportedAt: timestampSchema,
  preferences: preferencesSchema.nullable(),
});

export type ExportAbout = z.infer<typeof exportAboutSchema>;

/** What each list is made of. */
export const exportRecordSchemas = {
  titles: titleSchema.extend({
    seasons: z.array(seasonSchema.extend(writtenSchema.shape)).max(MAX_SEASONS),
    seasonsFrom: seasonsFromSchema.nullable(),
  }),
  stubs: stubSchema.refine(isPossibleStub),
  viewings: viewingRecordSchema,
  suggestions: suggestionSchema,
  tasteRules: tasteRuleSchema,
  changes: changeSchema
    .and(z.object({ writeId: idSchema.nullable(), undoneAt: timestampSchema.nullable() }))
    .refine(({ clientId }) => (clientId ?? '').length <= MAX_CLIENT_ID_LENGTH)
    .refine(
      (change) =>
        change.entity !== 'stub' || (isPossibleStub(change.before) && isPossibleStub(change.after)),
    ),
} satisfies Record<ExportList, z.ZodType>;

const fileSchema = exportAboutSchema.extend({
  titles: z.array(exportRecordSchemas.titles),
  stubs: z.array(exportRecordSchemas.stubs),
  viewings: z.array(exportRecordSchemas.viewings),
  suggestions: z.array(exportRecordSchemas.suggestions),
  tasteRules: z.array(exportRecordSchemas.tasteRules),
  changes: z.array(exportRecordSchemas.changes),
} satisfies Record<ExportList, z.ZodType>);

/**
 * The file that an export makes, which is what an import has to read. The records are those
 * of the library, with the same rules, and a field that none of them has is refused at any depth.
 */
export const libraryExportSchema = z.unknown().transform((file, context) => {
  const { data, error } = fileSchema.safeParse(file);
  if (data && !losesFields(file, data)) return data;
  const issues = error?.issues ?? [
    { message: 'A field that this version does not have', path: [] },
  ];
  for (const { message, path } of issues) context.addIssue({ code: 'custom', message, path });
  return z.NEVER;
});
