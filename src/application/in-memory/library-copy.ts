import type { LibraryCopy, ViewingLine } from '../ports/library-copy.ts';

type Rows = Partial<Record<Parameters<LibraryCopy['readRecords']>[0], readonly object[]>>;

/** A copy of these rows, one to a piece. Its IDs are the places in the list, from 1. */
export function createInMemoryCopy(rows: Rows = {}, viewings: readonly ViewingLine[] = []) {
  let mark = 'mark 0';
  let writes = 0;
  function pieceOf<Row>(list: readonly Row[], after: string) {
    const place = Number(after);
    const row = list[place];
    if (row === undefined) return null;
    return { row, bytes: JSON.stringify(row).length, last: String(place + 1) };
  }
  const copy: LibraryCopy = {
    readMark: async () => mark,
    async readRecords(list, after) {
      const piece = pieceOf(rows[list] ?? [], after);
      return piece && { ...piece, rows: JSON.stringify(piece.row) };
    },
    async readViewings(after) {
      const piece = pieceOf(viewings, after);
      return piece && { ...piece, rows: [piece.row] };
    },
  };
  return {
    copy,
    /** As if something were written meanwhile. */
    change() {
      writes += 1;
      mark = `mark ${writes}`;
    },
  };
}
