/** What Cloudflare may mention besides the values that are known: IDs, e-mail and network addresses. */
const patterns = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,
  // Not after a hyphen, because a bookmark ends like that, and the owner needs to read it.
  /(?<![\w-])[0-9a-f]{32}\b/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/g,
];

/**
 * This repository is public, and so are its logs. GitHub hides secrets by itself, but not
 * variables, nor a value that a tool has changed, so everything that is printed passes here.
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
  const longestFirst = [...new Set(forms)].sort((a, b) => b.length - a.length);
  return (text) => {
    const known = longestFirst.reduce((rest, value) => rest.replaceAll(value, '[private]'), text);
    return patterns.reduce((rest, pattern) => rest.replace(pattern, '[private]'), known);
  };
}
