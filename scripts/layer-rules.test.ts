import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const allowed = [
  ['src/domain/stub.test.ts', 'vitest'],
  ['src/domain/stub.test.ts', 'fast-check'],
  ['src/application/log-viewings.test.ts', 'vitest'],
  ['src/domain/stub.ts', 'zod'],
  ['src/domain/stub.ts', './rating.ts'],
  ['src/application/log-viewings.ts', '#domain/stub.ts'],
  ['src/application/log-viewings.ts', './ports/clock.ts'],
  ['src/infrastructure/d1/stubs.ts', '#application/ports/stubs.ts'],
  ['src/infrastructure/d1/stubs.ts', 'drizzle-orm'],
  ['src/api/stubs.ts', '#application/log-viewings.ts'],
  ['src/api/stubs.ts', 'hono'],
  ['src/mcp/tools.ts', '#application/log-viewings.ts'],
  ['src/client/app.tsx', '#domain/stub.ts'],
  ['src/client/screens/list.tsx', '../app.tsx'],
  ['src/client/app.tsx', 'react-dom/client'],
  ['src/client/app.tsx', 'hono/client'],
  ['src/client/app.tsx', '#api/client-type.ts'],
  ['src/worker.ts', '#infrastructure/d1/stubs.ts'],
] as const;

const rejected = [
  ['src/domain/stub.ts', 'react'],
  ['src/domain/stub.ts', 'node:crypto'],
  ['src/domain/stub.ts', '#domain/../application/log-viewings.ts'],
  ['src/domain/stub.ts', '../../node_modules/react/index.js'],
  ['src/domain/stub.ts', '../worker.js'],
  ['src/application/log-viewings.ts', '../infrastructure'],
  ['src/application/log-viewings.ts', '../worker.js'],
  ['src/application/log-viewings.ts', '../../scripts/commit-message.ts'],
  ['src/infrastructure/d1/stubs.ts', '#api'],
  ['src/infrastructure/d1/stubs.ts', '../../client'],
  ['src/infrastructure/d1/stubs.ts', '../../worker.ts'],
  ['src/infrastructure/d1/stubs.ts', 'hono'],
  ['src/api/stubs.ts', '../infrastructure'],
  ['src/api/stubs.ts', '../worker.ts'],
  ['src/api/stubs.ts', 'drizzle-orm/d1'],
  ['src/api/stubs.ts', '@modelcontextprotocol/server'],
  ['src/mcp/tools.ts', '../worker.ts'],
  ['src/mcp/tools.ts', 'drizzle-orm'],
  ['src/mcp/tools.ts', 'hono'],
  ['src/client/app.tsx', '#api'],
  ['src/client/app.tsx', '../application'],
  ['src/client/app.tsx', 'drizzle-orm'],
  ['src/client/app.tsx', 'node:fs'],
  ['src/domain/stub.ts', '#application/log-viewings.ts'],
  ['src/domain/stub.ts', '../application/log-viewings.ts'],
  ['src/application/log-viewings.ts', 'drizzle-orm'],
  ['src/application/log-viewings.ts', 'zod'],
  ['src/application/log-viewings.ts', '#infrastructure/d1/stubs.ts'],
  ['src/application/log-viewings.ts', '../infrastructure/d1/stubs.ts'],
  ['src/infrastructure/d1/stubs.ts', '#api/stubs.ts'],
  ['src/infrastructure/d1/stubs.ts', '../../mcp/tools.ts'],
  ['src/api/stubs.ts', '#infrastructure/d1/stubs.ts'],
  ['src/api/stubs.ts', '#mcp/tools.ts'],
  ['src/mcp/tools.ts', '#infrastructure/d1/stubs.ts'],
  ['src/mcp/tools.ts', '#api/stubs.ts'],
  ['src/client/app.tsx', '#application/log-viewings.ts'],
  ['src/client/app.tsx', '#api/stubs.ts'],
  ['src/client/app.tsx', '../infrastructure/d1/stubs.ts'],
  ['src/client/app.tsx', '../worker.ts'],
  ['src/domain/stub.ts', '../../e2e/test-setup.ts'],
  ['src/application/log-viewings.ts', '../../e2e/test-setup.ts'],
  ['src/infrastructure/d1/stubs.ts', '../../../e2e/test-setup.ts'],
  ['src/api/stubs.ts', '../../e2e/test-setup.ts'],
  ['src/mcp/tools.ts', '../../e2e/test-setup.ts'],
  ['src/client/app.tsx', '../../e2e/test-setup.ts'],
] as const;

/** Lints one invented file per case with the real configuration, and returns the rejected cases. */
function lintImports(cases: readonly (readonly [file: string, specifier: string])[]): string[] {
  const root = mkdtempSync(join(tmpdir(), 'counterfoil-layers-'));
  copyFileSync('biome.json', join(root, 'biome.json'));
  const caseByFile = new Map(
    cases.map(([file, specifier], index) => {
      const path = join(dirname(file), `case-${index}-${basename(file)}`);
      mkdirSync(join(root, dirname(file)), { recursive: true });
      writeFileSync(join(root, path), `import { thing } from '${specifier}';\nthing();\n`);
      return [path, `${file} -> ${specifier}`];
    }),
  );

  const result = spawnSync(
    resolve('node_modules/.bin/biome'),
    [
      'lint',
      '--only=style/noRestrictedImports',
      '--vcs-enabled=false',
      '--reporter=json',
      '--max-diagnostics=none',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  rmSync(root, { recursive: true });

  const report: { diagnostics: { category: string; location: { path: string } }[] } = JSON.parse(
    result.stdout,
  );
  return report.diagnostics
    .filter(({ category }) => category === 'lint/style/noRestrictedImports')
    .map(({ location }) => caseByFile.get(location.path) ?? location.path);
}

/** Lints one invented file with the real configuration and manifest, and returns the report. */
function lintSource(file: string, source: string): string {
  const root = mkdtempSync(join(tmpdir(), 'counterfoil-lint-'));
  copyFileSync('biome.json', join(root, 'biome.json'));
  copyFileSync('package.json', join(root, 'package.json'));
  mkdirSync(join(root, dirname(file)), { recursive: true });
  writeFileSync(join(root, file), source);
  const { stdout } = spawnSync(
    resolve('node_modules/.bin/biome'),
    ['lint', '--vcs-enabled=false', '--reporter=json', file],
    { cwd: root, encoding: 'utf8' },
  );
  rmSync(root, { recursive: true });
  return stdout;
}

test('test libraries stay out of production code', () => {
  const source = "import { vi } from 'vitest';\nvi.fn();\n";

  expect(lintSource('src/domain/stub.ts', source)).toContain('noUndeclaredDependencies');
  expect(lintSource('src/domain/stub.test.ts', source)).not.toContain('noUndeclaredDependencies');
});

test('only the imports that cross a layer boundary are rejected', () => {
  const rejectedCases = lintImports([...allowed, ...rejected]);

  expect(rejectedCases.toSorted()).toEqual(
    rejected.map(([file, specifier]) => `${file} -> ${specifier}`).toSorted(),
  );
});
