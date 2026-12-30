# Performance

What SPEC.md 12 asks for, and what was last measured.

## Measuring

`pnpm perf` builds the app, writes an invented library of 2,000 titles, measures and prints every
figure as JSON. It needs `pnpm e2e:install` once. It takes about ten minutes, and nothing else
should be busy meanwhile. `RUNS`, `TITLES` and `OUTPUT` (a file for the figures) change what it
does.

It runs on this computer only, against the built Worker and a local database, and compresses
responses with Brotli where Cloudflare may. Lighthouse uses its mobile profile, which simulates a
slow 4G connection and a slow phone. The other browser figures slow the processor to a quarter.

`pnpm check` gates the initial JavaScript (150 KB) and CSS (20 KB), both in gzip, in
`scripts/production-build.test.ts`. The other figures gate nothing.

## Results

30 December 2026, Apple M4 with 10 cores, macOS (Darwin 27.3.0), Lighthouse 13.9.1. Medians of
5 runs, with the lowest and highest, unless said otherwise. KB is 1,000 bytes.

| Measure                                          | Budget         | Sign-in page         | Library of 2,000 titles                            |
| ------------------------------------------------ | -------------- | -------------------- | -------------------------------------------------- |
| LCP, first visit                                 | 1.8s           | 0.92s (0.92 to 0.92) | **2.32s (2.32 to 2.32)**                           |
| INP                                              | 150ms          | not measured         | 40ms (32 to 48). **216ms with 1,808 stubs drawn**  |
| CLS                                              | 0.02           | 0                    | 0                                                  |
| Initial JavaScript, gzip                         | 150 KB         | 144.7 KB             | 140.3 KB                                           |
| Initial CSS, gzip                                | 20 KB          | 6.5 KB               | 6.7 KB                                             |
| Shell ready on repeat visit                      | 500ms          | not measured         | 56ms (55 to 81)                                    |
| Local library search                             | 50ms           |                      | 0.6ms, p95 1.3ms, of 50 searches                   |
| API reads, server time at p95                    | 100ms          |                      | 7ms for the slowest of 17 reads, 100 requests each |
| Lighthouse performance                           | 100            | 100                  | **98 (98 to 98)**                                  |
| Lighthouse accessibility, best practices and SEO | 100            | 100                  | 100                                                |
| Lighthouse agentic browsing                      | all that apply | all pass             | all pass                                           |

The agentic browsing checks that apply are the accessibility tree, layout shift and `llms.txt`.
The WebMCP and ARD checks do not apply.

Server time is that of a local database. It says that no read is slow by itself, and nothing about
the network or D1 in production.

## What misses its budget

- **LCP of the library.** The first thing as large as a title is one of the stubs, which needs the
  app's script and then the answers about the session and the stubs. About 120 KB of script and the
  90 KB font come first. It was 2.63s until the page asked for the app beside its first script.
- **INP with the whole library drawn.** Only after scrolling through every page of the watched
  list, typing in the search redraws about 1,800 stubs.

## Splitting by route

The library comes with the app, as it is what the app opens on. A title's page, Up next, Add, the
log sheet, Settings and its pages, setup and the sign-in page are each fetched when first needed,
which the budget test checks for those that a signed-in owner does not see at once.
