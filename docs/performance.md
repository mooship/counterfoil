# Performance

What SPEC.md 12 asks for, and what was last measured.

## Measuring

`pnpm perf` builds the app, writes an invented library of 2,000 titles, measures and prints every
figure as JSON. It needs `pnpm e2e:install` once. It takes about 25 minutes, and nothing else
should be busy meanwhile. `RUNS`, `TITLES`, `ONLY` (the parts to measure) and `OUTPUT` (a file
for the figures) change what it does.

It runs on this computer only, against the built Worker and a local database, and compresses
responses with Brotli where Cloudflare may. Lighthouse uses its mobile profile, which simulates a
slow 4G connection and a slow phone. The other browser figures slow the processor to a quarter.

The library has 500 series, of which 120 are in progress, which is three pages of them.

`pnpm check` gates the initial JavaScript (150 KB) and CSS (20 KB), both in gzip, in
`scripts/production-build.test.ts`. The other figures gate nothing.

On each pull request, the CI job "Performance (information only)" runs a short version,
`RUNS=3 ONLY=sizes,lighthouse pnpm perf`, and puts the figures beside their budgets in the summary
of the job. A figure over its budget does not turn it red. With so few runs on a shared machine,
its figures are rougher than those of the full measurement.

## Results

30 December 2026, Apple M4 with 10 cores, macOS (Darwin 27.3.0), Lighthouse 13.9.1. Medians of
5 runs, with the lowest and highest, unless said otherwise. KB is 1,000 bytes.

| Measure                                          | Budget         | Sign-in page             | Library of 2,000 titles                                           |
| ------------------------------------------------ | -------------- | ------------------------ | ----------------------------------------------------------------- |
| LCP, first visit, simulated by Lighthouse        | 1.8s           | 0.93s (0.92 to 0.93)     | 0.98s (0.97 to 0.98)                                              |
| LCP, first visit, really slowed                  | 1.8s           | **2.87s (2.86 to 2.88)** | **2.65s (2.64 to 2.66)**                                          |
| INP                                              | 150ms          | not measured             | 32ms (32 to 40), and 16ms (under 16 to 24) with 1,728 stubs drawn |
| CLS                                              | 0.02           | 0                        | 0                                                                 |
| Initial JavaScript, gzip                         | 150 KB         | 146.0 KB                 | 141.6 KB                                                          |
| Initial CSS, gzip                                | 20 KB          | 6.9 KB                   | 7.2 KB                                                            |
| Shell ready on repeat visit                      | 500ms          | not measured             | 138ms (136 to 145)                                                |
| Local library search                             | 50ms           |                          | 0.5ms, p95 1.3ms, of 50 searches                                  |
| API reads, server time at p95                    | 100ms          |                          | 7ms for the slowest of 17 reads, 100 requests each                |
| Lighthouse performance                           | 100            | 100                      | 100                                                               |
| Lighthouse accessibility, best practices and SEO | 100            | 100                      | 100                                                               |
| Lighthouse agentic browsing                      | all that apply | all pass                 | all pass                                                          |

The agentic browsing checks that apply are the accessibility tree, layout shift and `llms.txt`.
The WebMCP and ARD checks do not apply.

Server time is that of a local database. It says that no read is slow by itself, and nothing about
the network or D1 in production.

## What the two figures for LCP say

Lighthouse scores a simulation. Where the first thing drawn is also the largest, it takes the page
to have needed none of its modules, so its figure leaves out the app's own script. That was always so
for the sign-in page, and is so for the library since it is drawn at once. The score of 100 is
Lighthouse's, and is no proof that the budget is met.

The second figure is from Lighthouse with the network and the processor really slowed, which adds
562ms to every request. By that one, both pages miss the budget. What sets the floor:

- 1.1s: the page is asked for, and then its files, at 562ms each.
- 1.0s: about 190 KB in Brotli at 184 KB a second. Some 95 KB of it is React, the router and the
  query client, and 45 KB the font.
- The rest is the work of a phone's processor.

So 1.8s, measured that way, leaves room for about a quarter of what is sent, which would take other
libraries or rendering on the server, both of which SPEC.md 2 has settled.

## What was done for it

Before and after, by the same measures: the library's LCP went from 2.32s to 0.97s simulated, and
from 4.14s to 2.65s really slowed (3 runs before, when the build did not yet declare the font and so
did not draw with it). Typing with the whole library drawn went from 200ms (200 to 208, 3 runs) to
16ms.

- `public/theme.js` asks for the session and the library's first pages while the app is on its way.
  `src/client/server/ahead.ts` hands the answers over, behind the same check of the session.
- The app takes those answers in before it draws, for at most 100ms. Blank tickets, once drawn, stay
  for 300ms, as React takes no fallback away sooner. This is why the shell on a repeat visit is
  later than it was, at 56ms.
- The build had dropped the style sheet that declares the font, so the app had never been drawn
  in Archivo. It is now, and every figure here was measured so.
- The Latin letters of the font are cut to the widths and weights in use: 45 KB in place of 90 KB.
  `pnpm fonts` makes the files.
- Of many series in progress, the first page is drawn while the rest is read. With 480 of them the
  simulated LCP was 1.00s, where it had been about 2.9s with 450.
- The formatters of dates and numbers are kept, and a typed letter no longer draws the sections again.

## Splitting by route

The library comes with the app, as it is what the app opens on. A title's page, Up next, Add, the
log sheet, Settings and its pages, setup and the sign-in page are each fetched when first needed,
which the budget test checks for those that a signed-in owner does not see at once.
