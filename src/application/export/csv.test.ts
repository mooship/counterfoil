import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { csvLine } from './csv.ts';

/**
 * Reads as a spreadsheet does, with whatever separates cells where it runs. Quotes count only
 * at the start of a cell, so with another separator than ours most text is read as if it had none.
 */
function read(file: string, separator = ','): string[] {
  const cells: string[] = [];
  let at = 0;
  while (at < file.length) {
    let cell = '';
    if (file[at] === '"') {
      const quoted = /"((?:[^"]|"")*)(?:"|$)/y;
      quoted.lastIndex = at;
      const [whole = '', text = ''] = quoted.exec(file) ?? [];
      cell = text.replaceAll('""', '"');
      at += whole.length;
    }
    while (at < file.length && file[at] !== separator && !/[\r\n]/.test(file[at] ?? '')) {
      cell += file[at];
      at += 1;
    }
    cells.push(cell);
    at += file.startsWith('\r\n', at) ? 2 : 1;
  }
  return cells;
}

const canRun = (cell: string) => /^\s*[=+\-@＝＋－＠﹦﹢﹣﹫]/u.test(cell);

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
  '\tSilt',
  ' =1+1',
  '\u00a0=1+1',
  '＝1+1',
  '＋1',
  '－1',
  '＠SUM(A1)',
  '﹦1+1',
  '﹢1',
  '﹣1',
  '﹫SUM(A1)',
])('%j cannot run as a formula', (text) => {
  expect(read(csvLine([text]))).toEqual([`'${text}`]);
});

test.for(['\t=1+1', '\r=1+1', '\n=1+1'])('%j cannot either, wherever it is split', (text) => {
  expect(read(csvLine([text]))).toEqual([`'${text[0]}'=1+1`]);
});

test.for(['Silt', '7 = 7', 'A-Z', 'me@example.com', "'Tis", 'Good; not great', 'One\n\ntwo'])(
  '%j is left as it is',
  (text) => {
    expect(read(csvLine([text]))).toEqual([text]);
  },
);

test.for([
  "Good;=cmd|'/C calc'!A0;",
  'Good; =1+1',
  'Good\n=1+1',
  'Good\r\n-1',
  'Good\t@SUM(A1)',
  'Good;"=1+1"',
  'sea; =1+1',
  'one;=1;+2;\n﹣3',
])('%j cannot run where cells are separated by something else', (text) => {
  for (const separator of [',', ';', '\t']) {
    const cells = read(csvLine(['Silt', 7, text, null, text]), separator);
    expect(cells.filter(canRun)).toEqual([]);
    // Or the reader above would find nothing in what is not escaped either.
    const plain = `"Silt",7,"${text.replaceAll('"', '""')}"\r\n`;
    if (separator === (text.includes('\t') ? '\t' : ';')) {
      expect(read(plain, separator).filter(canRun)).not.toEqual([]);
    }
  }
});

// A longer text than any field holds, so that work that grows with its square runs out of time.
test.for(['\n', '\t', '\n"', '; '])('a long run of %j takes no longer than other text', (run) => {
  const text = `a${run.repeat(100_000)}b`;

  expect(csvLine([text])).toBe(`"${text.replaceAll('"', '""')}"\r\n`);
});

test('whatever is written is a line of as many cells, and none is a formula to anyone', () => {
  const piece = fc.constantFrom(...'=+-@＝﹦;\t\r\n", x\'');
  const text = fc.oneof(fc.string({ unit: 'binary' }), fc.string({ unit: piece }));
  fc.assert(
    fc.property(fc.array(fc.option(text), { minLength: 1 }), (cells) => {
      const line = csvLine(cells);
      expect(read(line)).toHaveLength(cells.length);
      for (const separator of [',', ';', '\t']) {
        expect(read(line + line, separator).filter(canRun)).toEqual([]);
      }
    }),
    { numRuns: 2_000 },
  );
});
