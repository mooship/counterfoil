import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync, Visitor } from 'vite';
import { afterEach, expect, test } from 'vitest';

/** Every file of these folders is shared, however deep. */
const FOLDERS = ['components', 'states'];
/** And these, which screens share from where they live. */
const ALSO = [
  'frame/saved.tsx',
  'screens/settings/action-label.tsx',
  'screens/settings/confirm-sheet.tsx',
  'screens/settings/failure-notice.tsx',
];
/** Drawn by a component that the gallery shows, and by nothing else. */
const WITHIN = [
  // By `Waiting drawn="library"`.
  'states/library-blanks.tsx: LibraryBlanks',
];

/** Read by a parser, so that neither a comment nor a string counts as anything. */
function parse(path: string) {
  const { program, errors } = parseSync(path, readFileSync(path, 'utf8'));
  if (errors.length > 0) throw new Error(`${path} could not be read`);
  return program;
}

/** What a file exports, by name. `default` and `*` stand for exports that have none. */
function exportsOf(path: string): string[] {
  return parse(path).body.flatMap((node) => {
    if (node.type === 'ExportDefaultDeclaration') return ['default'];
    if (node.type === 'ExportAllDeclaration') return node.exportKind === 'type' ? [] : ['*'];
    if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') return [];
    const { declaration, specifiers } = node;
    if (declaration?.type === 'VariableDeclaration') {
      return declaration.declarations.flatMap(({ id }) =>
        id.type === 'Identifier' ? [id.name] : [],
      );
    }
    if (declaration) {
      return 'id' in declaration && declaration.id?.type === 'Identifier'
        ? [declaration.id.name]
        : [];
    }
    return specifiers.flatMap(({ exported, exportKind }) =>
      exportKind !== 'type' && exported.type === 'Identifier' ? [exported.name] : [],
    );
  });
}

/** The imports that the gallery draws, as `file: name`. */
function drawnBy(gallery: string, client: string): Set<string> {
  const program = parse(gallery);
  const elements = new Set<string>();
  new Visitor({
    JSXOpeningElement: ({ name }) => {
      if (name.type === 'JSXIdentifier') elements.add(name.name);
    },
  }).visit(program);

  return new Set(
    program.body.flatMap((node) => {
      if (node.type !== 'ImportDeclaration') return [];
      const file = posix.relative(client, join(dirname(gallery), node.source.value));
      return node.specifiers.flatMap((specifier) =>
        specifier.type === 'ImportSpecifier' &&
        specifier.imported.type === 'Identifier' &&
        elements.has(specifier.local.name)
          ? [`${file}: ${specifier.imported.name}`]
          : [],
      );
    }),
  );
}

/** The shared components that /design does not show, and the exports that cannot be checked. */
function unshown(client: string): string[] {
  const found = FOLDERS.flatMap((folder) =>
    readdirSync(join(client, folder), { recursive: true, encoding: 'utf8' }).map(
      (file) => `${folder}/${file}`,
    ),
  );
  const shared = [...found, ...ALSO].filter(
    (file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'),
  );
  const drawn = drawnBy(join(client, 'design/gallery.tsx'), client);

  return shared.flatMap((file) =>
    exportsOf(join(client, file)).flatMap((name) => {
      if (name === 'default' || name === '*') return [`${file}: export ${name}, name it instead`];
      // A component is named in Pascal case, which leaves out hooks and constants.
      if (!/^[A-Z](?=.*[a-z])/.test(name)) return [];
      const component = `${file}: ${name}`;
      return drawn.has(component) || WITHIN.includes(component) ? [] : [component];
    }),
  );
}

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

/** A client with one component, which its gallery shows, and whatever a case adds. */
function clientWith(files: Record<string, string>): string {
  const client = mkdtempSync(join(tmpdir(), 'counterfoil-gallery-'));
  folders.push(client);
  const all = {
    'components/shown.tsx': 'export const Shown = () => null;',
    'states/states.tsx': '',
    'design/gallery.tsx': `import { Shown } from '../components/shown.tsx';
      export const Gallery = () => <Shown />;`,
    ...Object.fromEntries(ALSO.map((file) => [file, ''])),
    ...files,
  };
  for (const [file, source] of Object.entries(all)) {
    mkdirSync(dirname(join(client, file)), { recursive: true });
    writeFileSync(join(client, file), source);
  }
  return client;
}

test('every shared component is shown in /design', () => {
  expect(unshown(fileURLToPath(new URL('../src/client', import.meta.url)))).toEqual([]);
});

test('passes over what is shown, hooks, constants and types', () => {
  const client = clientWith({
    'components/other.tsx': `export const SHOWN_FOR = 1;
      export function useOther() {}
      export type Other = string;`,
  });

  expect(unshown(client)).toEqual([]);
});

test.for([
  ['a new file among the states', 'states/offline.tsx', 'export function Offline() {}', 'Offline'],
  ['a folder within the components', 'components/a/deep.tsx', 'export class Deep {}', 'Deep'],
])('finds a component in %s', ([, file, source, name]) => {
  expect(unshown(clientWith({ [file as string]: source as string }))).toEqual([`${file}: ${name}`]);
});

test('is not satisfied by a comment or a string', () => {
  const client = clientWith({
    'design/gallery.tsx': `// <Shown />
      import { Shown } from '../components/shown.tsx';
      export const Gallery = () => <p title="<Shown />">{/* <Shown /> */}</p>;`,
  });

  expect(unshown(client)).toEqual(['components/shown.tsx: Shown']);
});

test.for([
  'export default function () {}',
  'const Hidden = () => null; export { Hidden as default };',
  "export * from './shown.tsx';",
])('refuses `%s`, which has no name to look for', (source) => {
  expect(unshown(clientWith({ 'components/hidden.tsx': source }))).toEqual([
    expect.stringMatching(/^components\/hidden\.tsx: export (default|\*), name it instead$/),
  ]);
});
