import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { expect, test } from 'vitest';

test('the real build stops when a component cannot be compiled', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-compiler-'));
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
