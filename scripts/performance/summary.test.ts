import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { auditRows, createSummary, sizeRows } from './summary.ts';

const one = (median: number) => ({ median });

function file() {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-summary-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  return join(folder, 'summary.md');
}

test('sizes are said beside their budgets, and one over is marked', () => {
  expect(sizeRows('library', { javascript: 150_000, css: 20_100 })).toEqual([
    '| Initial JavaScript, gzip | library | 150 KB | 150.0 KB |',
    '| Initial CSS, gzip | library | 20 KB | 20.1 KB, **over** |',
  ]);
});

test('what Lighthouse found is said beside the budgets, and what misses one is marked', () => {
  const found = {
    scores: { performance: one(99), accessibility: one(100) },
    lcp: one(1_900),
    cls: one(0.001),
  };

  expect(auditRows('sign-in page', found)).toEqual([
    '| LCP, simulated | sign-in page | 1.8s | 1.90s, **over** |',
    '| CLS | sign-in page | 0.02 | 0.001 |',
    '| Lighthouse performance | sign-in page | 100 | 99, **under** |',
    '| Lighthouse accessibility | sign-in page | 100 | 100 |',
  ]);
});

test('each figure is in the file as soon as it is told, under one head', () => {
  const summary = file();
  const tell = createSummary(summary, 3);
  expect(existsSync(summary)).toBe(false);

  tell(['| first |']);
  expect(readFileSync(summary, 'utf8')).toMatch(/median of 3 runs.+\n\| --- .+\n\| first \|\n$/s);

  tell(['| second |']);
  const text = readFileSync(summary, 'utf8');
  expect(text).toMatch(/\| first \|\n\| second \|\n$/);
  expect(text.match(/\| Measure /g)).toHaveLength(1);
});

test('where there is no file, as by hand, nothing is written', () => {
  expect(() => createSummary(undefined, 5)(['| first |'])).not.toThrow();
});
