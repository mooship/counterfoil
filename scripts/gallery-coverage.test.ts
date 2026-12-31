import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const client = new URL('../src/client/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, client), 'utf8');

/** Where what is shared between screens is defined. A new file among the components counts too. */
const shared = [
  ...readdirSync(new URL('components/', client))
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .map((file) => `components/${file}`),
  'states/states.tsx',
  'frame/saved.tsx',
];

// A component is named in Pascal case, which leaves out hooks and constants.
const components = shared.flatMap((file) =>
  [...read(file).matchAll(/^export (?:function|const) ([A-Z][a-z]\w*)/gm)].map(([, name]) => name),
);

test('every shared component is shown in /design', () => {
  const gallery = read('design/gallery.tsx');

  expect(components).toContain('Stub');
  expect(components.filter((name) => !new RegExp(`<${name}[\\s/>]`).test(gallery))).toEqual([]);
});
