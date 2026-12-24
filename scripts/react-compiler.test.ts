import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { expect, test } from 'vitest';

/** Inside the project, to find React, but not in node_modules, which the compiler skips. */
function temporaryFolder(): string {
  mkdirSync('dist', { recursive: true });
  return mkdtempSync(join('dist', 'compiler-'));
}

test('the real build stops when a component cannot be compiled', async () => {
  const folder = temporaryFolder();
  const input = join(folder, 'mutates-props.jsx');
  writeFileSync(
    input,
    'export function Name(props) { props.name = "changed"; return <p>{props.name}</p>; }',
  );

  await expect(
    build({
      configFile: 'vite.config.ts',
      logLevel: 'silent',
      build: { write: false, rolldownOptions: { input } },
    }),
  ).rejects.toThrow('cannot be modified');

  rmSync(folder, { recursive: true });
});

test('a component may give its props default values', async () => {
  const folder = temporaryFolder();
  const input = join(folder, 'default-prop.jsx');
  writeFileSync(input, "export function Name({ name = 'Silt' }) { return <p>{name}</p>; }");

  await expect(
    build({
      configFile: 'vite.config.ts',
      logLevel: 'silent',
      build: { write: false, rolldownOptions: { input } },
    }),
  ).resolves.toBeDefined();

  rmSync(folder, { recursive: true });
});
