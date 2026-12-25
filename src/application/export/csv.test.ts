import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { csvLine } from './csv.ts';

/** Reads by RFC 4180, as a spreadsheet does, and knows nothing of how it was written. */
function read(line: string): string[] {
  const cells = line.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n$)/g);
  return [...cells].map(([, quoted, plain = '']) => quoted?.replaceAll('""', '"') ?? plain);
}

test('text is quoted, numbers are not, and what is not known is empty', () => {
  expect(csvLine(['Silt', 7, null, 'He said "no", twice\nand left'])).toBe(
    '"Silt",7,,"He said ""no"", twice\nand left"\r\n',
  );
});

test.for([
  '=1+1',
  '=HYPERLINK("https://example.com","Silt")',
  '+1',
  '-2+3',
  '@SUM(A1)',
  '\t=1+1',
  '\r=1+1',
  '\n=1+1',
  '\tSilt',
  ' =1+1',
  '\u00a0=1+1',
  '＝1+1',
  '＋1',
  '－1',
  '＠SUM(A1)',
])('%j cannot run as a formula', (text) => {
  expect(read(csvLine([text]))).toEqual([`'${text}`]);
});

test.for(['Silt', '7 = 7', 'A-Z', 'me@example.com', "'Tis"])('%j is left as it is', (text) => {
  expect(read(csvLine([text]))).toEqual([text]);
});

test('whatever is written is one line of as many cells, and none begins as a formula', () => {
  fc.assert(
    fc.property(fc.array(fc.string({ unit: 'binary' }), { minLength: 1 }), (cells) => {
      const back = read(csvLine(cells));
      expect(back.map((cell, index) => (cell === cells[index] ? cell : cell.slice(1)))).toEqual(
        cells,
      );
      expect(back.filter((cell) => /^[=+\-@\t\r\n]/.test(cell))).toEqual([]);
    }),
  );
});
