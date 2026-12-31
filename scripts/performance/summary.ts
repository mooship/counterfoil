/*
 * The table that `pnpm perf` adds to the summary of a job in CI, beside the budgets of SPEC.md 12.
 * It only tells: no figure here fails anything.
 */
import { appendFileSync } from 'node:fs';

type Median = { median: number };

const row = (measure: string, page: string, budget: string, found: string) =>
  `| ${measure} | ${page} | ${budget} | ${found} |`;
const marked = (found: string, isMissed: boolean, word = 'over') =>
  isMissed ? `${found}, **${word}**` : found;

export function sizeRows(page: string, { javascript, css }: { javascript: number; css: number }) {
  const size = (measure: string, bytes: number, budget: number) =>
    row(
      measure,
      page,
      `${budget / 1000} KB`,
      marked(`${(bytes / 1000).toFixed(1)} KB`, bytes > budget),
    );
  return [
    size('Initial JavaScript, gzip', javascript, 150_000),
    size('Initial CSS, gzip', css, 20_000),
  ];
}

export function auditRows(
  page: string,
  { scores, lcp, cls }: { scores: Record<string, Median>; lcp: Median; cls: Median },
) {
  return [
    row(
      'LCP, simulated',
      page,
      '1.8s',
      marked(`${(lcp.median / 1000).toFixed(2)}s`, lcp.median > 1800),
    ),
    row('CLS', page, '0.02', marked(String(cls.median), cls.median > 0.02)),
    ...Object.entries(scores).map(([name, { median }]) =>
      row(`Lighthouse ${name}`, page, '100', marked(String(median), median < 100, 'under')),
    ),
  ];
}

/** Writes rows as they come, so that what was measured stays if a later part fails. */
export function createSummary(file: string | undefined, runs: number) {
  let head = [
    '### Performance (information only)',
    '',
    `Nothing here gates a merge. Lighthouse figures are the median of ${runs} runs on a shared machine, so rougher than the full measurement in docs/performance.md.`,
    '',
    row('Measure', 'Page', 'Budget', 'Measured'),
    row('---', '---', '---', '---'),
  ];
  return (rows: string[]) => {
    if (!file) return;
    appendFileSync(file, `${[...head, ...rows].join('\n')}\n`);
    head = [];
  };
}
