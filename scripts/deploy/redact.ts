import { stripVTControlCharacters } from 'node:util';

/** What Cloudflare may mention besides the values that are known: IDs, e-mail and network addresses. */
const patterns = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,
  // Not after a hyphen, because a bookmark ends like that, and the owner needs to read it.
  /(?<![\w-])[0-9a-f]{32}\b/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/g,
];

/** Where a tool breaks a long line, perhaps inside a frame that it draws. */
const lineBreak = String.raw`(?:[ \t│|]*\r?\n[ \t│|]*)?`;

/** This value in any case, and with a line break anywhere in it. */
function patternFor(value: string): RegExp {
  const characters = Array.from(value, (one) =>
    one.replaceAll(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`),
  );
  return new RegExp(characters.join(lineBreak), 'gi');
}

/**
 * This repository is public, and so are its logs. GitHub hides secrets by itself, but not
 * variables, nor a value that a tool has changed, so everything that is printed passes here.
 * It has to see a text whole: a value that was cut in two is not recognised.
 */
export function createRedactor(privateValues: readonly string[]): (text: string) => string {
  const forms = privateValues
    .filter((value) => value.length > 2)
    .flatMap((value) => [
      value,
      encodeURIComponent(value),
      JSON.stringify(value).slice(1, -1),
      Buffer.from(value).toString('base64'),
    ]);
  // The longest first, or a hostname would leave the rest of its address behind.
  const known = [...new Set(forms)].sort((a, b) => b.length - a.length).map(patternFor);
  return (text) =>
    [...known, ...patterns].reduce(
      (rest, pattern) => rest.replace(pattern, '[private]'),
      stripVTControlCharacters(text),
    );
}
