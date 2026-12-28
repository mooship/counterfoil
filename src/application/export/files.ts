import { EXPORT_FORMAT, exportLists } from '#domain/export-file.ts';
import { EXPORT_VERSION, type ExportKind } from '#domain/library-export.ts';
import type { LibraryCopy, ViewingLine } from '../ports/library-copy.ts';
import type { PreferenceStore } from '../ports/preferences.ts';
import { BYTE_ORDER_MARK, csvLine } from './csv.ts';

export type ExportPorts = { copy: LibraryCopy; preferences: PreferenceStore; now: () => Date };

type Section = {
  /** What comes before its rows. */
  heading: string;
  read(
    copy: LibraryCopy,
    after: string,
    bytes: number,
  ): Promise<{ text: string; bytes: number; last: string } | null>;
};

type ExportFile = {
  name: string;
  extension: string;
  /**
   * How much a part holds, or a little more. For the JSON, which SQLite writes, the Worker only
   * passes the text on. The lines of the CSV it writes itself, which takes longer. Both stay
   * well under the 10 ms of CPU time that a request has (SPEC.md 17.1), and with one row more,
   * however long, under the 2,000,000 bytes that D1 allows for one value.
   */
  partBytes: number;
  opening(ports: ExportPorts): Promise<string>;
  sections: readonly Section[];
  closing: string;
};

const viewingColumns: Record<string, (viewing: ViewingLine) => string | number | null> = {
  Title: ({ title }) => title,
  Kind: ({ kind }) => kind,
  Year: ({ year }) => year,
  Season: ({ season }) => season,
  'Watched on': ({ watchedOn }) => watchedOn,
  'Date precision': ({ datePrecision }) => datePrecision,
  Finished: ({ completed }) => (completed ? 'yes' : 'no'),
  Rating: ({ rating }) => rating,
  Reaction: ({ reaction }) => reaction,
  Reasons: ({ reasons }) => reasons.join('; ') || null,
  'Where watched': ({ whereWatched }) => whereWatched,
  'Title rating': ({ titleRating }) => titleRating,
  'Title reaction': ({ titleReaction }) => titleReaction,
  'Title reasons': ({ titleReasons }) => titleReasons.join('; ') || null,
  Tags: ({ tags }) => tags.join('; ') || null,
};

/** How each file is written, from its first character to its last. See docs/export-format.md. */
export const exportFiles: Record<ExportKind, ExportFile> = {
  library: {
    name: 'library',
    extension: 'json',
    partBytes: 200_000,
    async opening({ preferences, now }) {
      const about = {
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        exportedAt: now(),
        preferences: await preferences.read(),
      };
      // The lists go on inside the same object.
      return JSON.stringify(about).slice(0, -1);
    },
    sections: exportLists.map((list, index) => ({
      heading: `${index === 0 ? '' : '\n]'},\n"${list}":[`,
      async read(copy, after, bytes) {
        const piece = await copy.readRecords(list, after, bytes);
        return piece && { ...piece, text: `${after === '' ? '' : ','}\n${piece.rows}` };
      },
    })),
    closing: '\n]}\n',
  },
  viewings: {
    name: 'viewings',
    extension: 'csv',
    partBytes: 75_000,
    opening: async () => BYTE_ORDER_MARK + csvLine(Object.keys(viewingColumns)),
    sections: [
      {
        heading: '',
        async read(copy, after, bytes) {
          const piece = await copy.readViewings(after, bytes);
          const columns = Object.values(viewingColumns);
          const lines = piece?.rows.map((row) => csvLine(columns.map((column) => column(row))));
          return piece && { ...piece, text: lines?.join('') ?? '' };
        },
      },
    ],
    closing: '',
  },
};
