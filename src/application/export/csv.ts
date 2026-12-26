/** Without it, Excel takes the file for one in an old encoding, and spoils every accent. */
export const BYTE_ORDER_MARK = '\uFEFF';
const LINE_END = '\r\n';

/**
 * What a spreadsheet can take for a formula: these signs, the wide and the small ones that some
 * turn into them, and a tab or a line break, which some drop before they look.
 */
const formulaStart = /^\s*[=+\-@＝＋－＠﹦﹢﹣﹫]|^[\t\r\n]/u;

/**
 * The same inside a text. Where a comma is the decimal sign, a spreadsheet splits lines at `;`,
 * and then takes most quotes for text and each line break for the end of a line. What follows
 * is a cell of its own there, with or without quotes at its start. It looks for a sign and back
 * from there, as looking on from every line break would read a long run of them again each time.
 */
const formulaInside = /(?=[=+\-@＝＋－＠﹦﹢﹣﹫])(?<=[;\t\r\n][\s"]*)/gu;

/**
 * One line, by RFC 4180. All text is quoted. Whatever could be a formula gets an apostrophe in
 * front, so that a title or a reaction that somebody else thought of cannot run as one.
 */
export function csvLine(cells: readonly (string | number | null)[]): string {
  return (
    cells
      .map((cell) => {
        if (cell === null) return '';
        if (typeof cell === 'number') return String(cell);
        const text = (formulaStart.test(cell) ? `'${cell}` : cell).replace(formulaInside, "'");
        return `"${text.replaceAll('"', '""')}"`;
      })
      .join(',') + LINE_END
  );
}
