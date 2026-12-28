import type { ExportList } from '#domain/export-file.ts';

/** Some rows in the order of their IDs, and where the next ones go on from. */
type Piece<Rows> = {
  rows: Rows;
  /** What the rows take in UTF-8, or near it. */
  bytes: number;
  last: string;
};

export type ViewingLine = {
  title: string;
  kind: string;
  year: number | null;
  season: number | null;
  /** No more of the date than is known, as in `2024`. */
  watchedOn: string | null;
  datePrecision: string;
  completed: boolean;
  rating: number | null;
  reaction: string | null;
  reasons: string[];
  whereWatched: string | null;
  titleRating: number | null;
  titleReaction: string | null;
  titleReasons: string[];
  tags: string[];
};

/**
 * Reads the whole library a piece at a time, for a file of the owner's. A piece is as many rows
 * after the one with the ID `after` as reach `bytes`, and at least one. Null if none is left.
 */
export type LibraryCopy = {
  /** Another text once anything has been written that a copy holds. */
  readMark(): Promise<string>;
  /** The rows as JSON, one to a line and with commas between them, as the database made it. */
  readRecords(list: ExportList, after: string, bytes: number): Promise<Piece<string> | null>;
  readViewings(after: string, bytes: number): Promise<Piece<ViewingLine[]> | null>;
};
