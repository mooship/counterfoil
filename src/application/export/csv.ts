/** Without it, Excel takes the file for one in an old encoding, and spoils every accent. */
export const BYTE_ORDER_MARK = '\uFEFF';
export const CSV_LINE_END = '\r\n';

/**
 * What a spreadsheet can take for a formula: these signs, the wide ones that some turn into
 * them, and a tab or a line break, which some drop before they look.
 */
const formulaStart = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/u;

/**
 * One line, by RFC 4180. All text is quoted. If it could be a formula it gets an apostrophe in
 * front, so that a title or a reaction that somebody else thought of cannot run as one.
 */
export function csvLine(cells: readonly (string | number | null)[]): string {
  return (
    cells
      .map((cell) => {
        if (cell === null) return '';
        if (typeof cell === 'number') return String(cell);
        const text = formulaStart.test(cell) ? `'${cell}` : cell;
        return `"${text.replaceAll('"', '""')}"`;
      })
      .join(',') + CSV_LINE_END
  );
}
