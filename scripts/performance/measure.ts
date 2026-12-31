/*
 * Measures every row of SPEC.md 12 on the built app, on the sign-in page and on a signed-in
 * library of invented titles. `pnpm perf` builds, seeds and measures, and prints the figures.
 * Nothing here gates a merge: the sizes are gated in scripts/production-build.test.ts.
 *
 * RUNS (5) sets how often each page is measured, TITLES (2000) the size of the library, ONLY which
 * parts to measure, as in `ONLY=lighthouse,interaction`, and OUTPUT names a file for all the
 * figures as JSON.
 *
 * CI runs a short version, with fewer RUNS and ONLY the sizes and Lighthouse, and gets a table of
 * those in the summary of the job.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, release, tmpdir, type } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import { type BrowserContext, chromium, type Page } from '@playwright/test';
import lighthouse from 'lighthouse';
import { build } from 'vite';
import { createInstance, prepare, seedSession } from '../../e2e/test-setup.ts';
import { type ServeOptions, serve } from '../built-worker.ts';
import { listenOnLoopback } from '../pwa/loopback.ts';
import { seed } from './seed.ts';
import { auditRows, createSummary, sizeRows } from './summary.ts';

const RUNS = Number(process.env['RUNS'] ?? 5);
const TITLES = Number(process.env['TITLES'] ?? 2000);
const ONLY = process.env['ONLY']?.split(',');
/** What a part measures, or nothing where others were asked for. */
const part = async <Result>(name: string, measure: () => Promise<Result>) =>
  !ONLY || ONLY.includes(name) ? measure() : undefined;
/** A mid-range phone is about a quarter as fast as the computer that measures. */
const CPU_SLOWDOWN = 4;
const DEBUG_PORT = 9418;
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo', 'agentic-browsing'];

let assets = '';

/** The built Worker on this computer, which compresses as Cloudflare does where it may. */
async function startCompressed(
  worker: BuildOutputWorker,
  values: Record<string, string>,
  options: ServeOptions,
) {
  assets = worker.assetsDir ?? '';
  let server: Awaited<ReturnType<typeof serve>> | undefined;
  const front = await listenOnLoopback((request, reply) => {
    (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const { host: _, connection: __, ...headers } = request.headers;
      const answer = await server?.fetch(request.url ?? '/', {
        method: request.method ?? 'GET',
        headers: headers as Record<string, string>,
        ...(chunks.length > 0 && { body: Buffer.concat(chunks) }),
        redirect: 'manual',
      });
      if (!answer) return reply.writeHead(503).end();
      const type = answer.headers.get('content-type') ?? '';
      const compress =
        /text|javascript|json|svg|manifest/.test(type) &&
        !answer.headers.get('cache-control')?.includes('no-transform') &&
        /\bbr\b/.test(String(request.headers['accept-encoding']));
      let body: Buffer = Buffer.from(await answer.arrayBuffer());
      if (compress && body.length > 0) body = brotliCompressSync(body);
      const dropped = ['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie'];
      const cookies = answer.headers.getSetCookie();
      reply.writeHead(answer.status, {
        ...Object.fromEntries([...answer.headers].filter(([name]) => !dropped.includes(name))),
        ...(compress && body.length > 0 && { 'content-encoding': 'br' }),
        ...(cookies.length > 0 && { 'set-cookie': cookies }),
      });
      reply.end(body);
    })().catch(() => reply.destroy());
  }, 0);
  const origin = `http://localhost:${front.port}`;
  server = await serve(worker, { ...values, PUBLIC_ORIGIN: origin }, options);
  return {
    ...server,
    origin,
    async close() {
      for (const listening of front.servers) {
        listening.closeAllConnections();
        listening.close();
      }
      await server?.close();
    },
  };
}

type Instance = Awaited<
  ReturnType<typeof createInstance<Awaited<ReturnType<typeof startCompressed>>>>
>;

function summarise(values: number[]) {
  const sorted = [...values].sort((one, other) => one - other);
  const at = (part: number) => sorted[Math.ceil(part * sorted.length) - 1] ?? Number.NaN;
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] as number)
      : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  return {
    median: round(median),
    min: round(sorted[0] as number),
    max: round(sorted.at(-1) as number),
    p95: round(at(0.95)),
  };
}

const tell = createSummary(process.env['GITHUB_STEP_SUMMARY'], RUNS);
/** Puts a figure in the summary of the job as soon as it is known. */
async function told<Result>(measured: Promise<Result>, rows: (result: Result) => string[]) {
  const result = await measured;
  tell(rows(result));
  return result;
}

const say = (what: string) => process.stderr.write(`${what} (load ${loadavg()[0]?.toFixed(1)})\n`);

/** A session can be put into the database only once, and its cookie into any number of browsers. */
let session: Awaited<ReturnType<BrowserContext['cookies']>> | undefined;

async function signedIn(context: BrowserContext, instance: Instance) {
  if (session) return context.addCookies(session);
  await seedSession(context, instance);
  session = await context.cookies();
}

async function withBrowser<Result>(
  instance: Instance | undefined,
  use: (context: BrowserContext) => Promise<Result>,
): Promise<Result> {
  const profile = mkdtempSync(join(tmpdir(), 'counterfoil-perf-'));
  const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: 412, height: 823 },
    args: [`--remote-debugging-port=${DEBUG_PORT}`],
  });
  try {
    if (instance) await signedIn(context, instance);
    return await use(context);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

async function slowed(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
}

const library = (page: Page) => page.locator('main ul li').first();

/** What a browser fetches to show the page, in gzip, as SPEC.md 12 counts it. */
async function sizes(url: string, instance: Instance | undefined, ready: (page: Page) => unknown) {
  return withBrowser(instance, async (context) => {
    const page = await context.newPage();
    const paths = new Set<string>();
    page.on('request', (request) => {
      if (['script', 'stylesheet'].includes(request.resourceType())) {
        paths.add(new URL(request.url()).pathname);
      }
    });
    await page.goto(url);
    await ready(page);
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    const total = (ending: string) =>
      [...paths]
        .filter((path) => path.endsWith(ending))
        .reduce((sum, path) => sum + gzipSync(readFileSync(join(assets, path))).length, 0);
    return { javascript: total('.js'), css: total('.css'), files: [...paths] };
  });
}

/** Or a session that was not taken up would have the sign-in page measured as the library. */
function reachedLibrary(audits: Record<string, { details?: unknown }>) {
  const asked = (audits['network-requests']?.details as { items?: { url: string }[] })?.items;
  if (!asked?.some((item) => item.url.endsWith('/api/stubs/search'))) {
    throw new Error('Lighthouse did not reach the signed-in library');
  }
}

/**
 * LCP with the network and the processor really slowed, as Lighthouse simulates them. Its
 * simulation takes a page whose first paint is its largest to need none of its modules, so there
 * it says little, and it never sees a wait that is no work, as one of React's.
 */
async function slowedLcp(url: string, instance: Instance | undefined) {
  const times = [];
  for (let run = 0; run < RUNS; run += 1) {
    say(`Slowed ${url} run ${run + 1}`);
    const result = await withBrowser(instance, () =>
      lighthouse(url, {
        port: DEBUG_PORT,
        logLevel: 'error',
        throttlingMethod: 'devtools',
        onlyAudits: ['largest-contentful-paint', 'cumulative-layout-shift', 'network-requests'],
      }),
    );
    if (instance) reachedLibrary(result?.lhr.audits ?? {});
    const value = result?.lhr.audits['largest-contentful-paint']?.numericValue;
    if (value === undefined) throw new Error('Lighthouse gave no LCP');
    times.push(value);
  }
  return summarise(times);
}

async function audit(url: string, instance: Instance | undefined) {
  const runs: {
    scores: Record<string, number>;
    failed: Record<string, string>;
    agentic: Record<string, string>;
    lcp: number;
    cls: number;
    tbt: number;
  }[] = [];
  let version = '';
  for (let run = 0; run < RUNS; run += 1) {
    say(`Lighthouse ${url} run ${run + 1}`);
    const result = await withBrowser(instance, () =>
      lighthouse(url, {
        port: DEBUG_PORT,
        logLevel: 'error',
        output: 'json',
        onlyCategories: CATEGORIES,
      }),
    );
    if (!result) throw new Error('Lighthouse gave no result');
    const { lhr } = result;
    version = lhr.lighthouseVersion;
    if (lhr.runtimeError) throw new Error(lhr.runtimeError.message);
    if (instance) reachedLibrary(lhr.audits);
    const scores: Record<string, number> = {};
    const failed: Record<string, string> = {};
    const agentic: Record<string, string> = {};
    for (const [id, category] of Object.entries(lhr.categories)) {
      scores[id] = Math.round((category.score ?? 0) * 100);
      for (const ref of category.auditRefs) {
        const each = lhr.audits[ref.id];
        if (!each) continue;
        const counts = !['notApplicable', 'manual', 'informative'].includes(each.scoreDisplayMode);
        if (id === 'agentic-browsing') {
          agentic[ref.id] = counts ? String(each.score) : each.scoreDisplayMode;
        }
        // Metrics under a perfect score are said by their weight, and insights have none.
        if (
          counts &&
          each.score !== null &&
          each.score < 1 &&
          (ref.weight > 0 || id === 'agentic-browsing')
        ) {
          failed[`${id}: ${ref.id}`] = each.displayValue ?? String(each.score);
        }
      }
    }
    const value = (id: string) => lhr.audits[id]?.numericValue ?? Number.NaN;
    runs.push({
      scores,
      failed,
      agentic,
      lcp: value('largest-contentful-paint'),
      cls: value('cumulative-layout-shift'),
      tbt: value('total-blocking-time'),
    });
  }
  const of = (read: (run: (typeof runs)[number]) => number) => summarise(runs.map(read));
  return {
    version,
    scores: Object.fromEntries(
      Object.keys(runs[0]?.scores ?? {}).map((id) => [id, of((run) => run.scores[id] as number)]),
    ),
    lcp: of((run) => run.lcp),
    cls: of((run) => run.cls),
    tbt: of((run) => run.tbt),
    agentic: runs[0]?.agentic,
    failed: runs.map((run) => run.failed),
  };
}

/** From asking for the page again, with the worker in place, to the bar of tabs being there. */
async function repeatVisit(instance: Instance) {
  return withBrowser(instance, async (context) => {
    const page = await context.newPage();
    await page.goto(instance.server.origin);
    await library(page).waitFor();
    await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
    await page.reload();
    await library(page).waitFor();
    // Not `waitForFunction`, which the content security policy refuses.
    await page.evaluate(`new Promise((done) => navigator.serviceWorker.controller
      ? done() : navigator.serviceWorker.addEventListener('controllerchange', () => done()))`);
    await page.addInitScript(`new MutationObserver((_, observer) => {
      if (!document.querySelector('nav a')) return;
      window.shellReady = performance.now();
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });`);
    await slowed(page);
    const times = [];
    for (let run = 0; run < RUNS; run += 1) {
      await page.reload();
      await library(page).waitFor();
      times.push((await page.evaluate('window.shellReady')) as number);
    }
    return summarise(times);
  });
}

/** The longest interaction, and how much the layout moved unasked, over a walk through the app. */
async function interact(instance: Instance) {
  const walks = [];
  for (let run = 0; run < RUNS; run += 1) {
    say(`Walk ${run + 1}`);
    walks.push(
      await withBrowser(instance, async (context) => {
        const page = await context.newPage();
        await page.addInitScript(`window.longest = 0; window.shifted = 0;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              if (entry.interactionId) window.longest = Math.max(window.longest, entry.duration);
          }).observe({ type: 'event', durationThreshold: 16, buffered: true });
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              if (!entry.hadRecentInput) window.shifted += entry.value;
          }).observe({ type: 'layout-shift', buffered: true });`);
        await slowed(page);
        await page.goto(instance.server.origin);
        await library(page).waitFor();
        const painted = () =>
          page.evaluate('new Promise((done) => requestAnimationFrame(() => setTimeout(done)))');
        const read = async () => {
          await painted();
          return (await page.evaluate('[window.longest, window.shifted]')) as [number, number];
        };
        const tabs = page.locator('nav a');
        for (const at of [1, 3, 0]) {
          await tabs.nth(at).click();
          await painted();
        }
        const search = page.getByRole('searchbox');
        await page.getByRole('button', { name: /^Filters/ }).click();
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await search.pressSequentially('amber har', { delay: 100 });
        await painted();
        await search.fill('');
        await page.getByText('List', { exact: true }).click();
        await painted();
        await page.locator('main ul li a').first().click();
        await page.getByRole('heading', { level: 1 }).waitFor();
        await painted();
        await page.goBack();
        await library(page).waitFor();
        const [inp, cls] = await read();

        // The hardest search there is: every watched stub fetched and drawn, and then typing.
        const items = page.locator('main ul li');
        // Read by itself, all that is in progress comes before there is a button for more.
        await page.getByRole('heading', { name: 'Watched', exact: true }).waitFor();
        const more = page.getByRole('button', { name: /more/i });
        while ((await more.count()) > 0) {
          const before = await items.count();
          await page.evaluate('scrollTo(0, document.body.scrollHeight)');
          await items.nth(before).waitFor({ state: 'attached' });
        }
        const loaded = await items.count();
        await page.evaluate('scrollTo(0, 0); window.longest = 0');
        // By the keyboard alone, as finding the field again for each letter is work in the page.
        await search.focus();
        await page.keyboard.type('amber har', { delay: 100 });
        const [whole] = await read();
        return { inp, cls, whole, loaded };
      }),
    );
  }
  return {
    inp: summarise(walks.map((walk) => walk.inp)),
    cls: summarise(walks.map((walk) => walk.cls)),
    wholeLibraryInp: summarise(walks.map((walk) => walk.whole)),
    stubsDrawn: walks[0]?.loaded,
  };
}

/** The search of the device alone, on as many stubs as the library has, on the slowed browser. */
async function search() {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: 'src/client/search/search-stubs.ts', formats: ['iife'], name: 'search' },
    },
  });
  const [bundle] = [result].flat() as { output: { code: string }[] }[];
  return withBrowser(undefined, async (context) => {
    const page = await context.newPage();
    await slowed(page);
    await page.addScriptTag({ content: bundle?.output[0]?.code ?? '' });
    const times = (await page.evaluate(`(() => {
      const items = Array.from({ length: ${TITLES} }, (_, at) => ({
        title: { kind: 'film', name: 'Amber Harbour ' + at, originalName: null,
          alternativeNames: [], genres: ['Drama'], originalLanguage: 'en' },
        stub: { id: String(at), status: 'watched', rating: 7,
          reaction: 'Slow to start, and worth staying for.', reasons: null, tags: ['rainy'] },
        lastWatchedOn: null,
      }));
      search.prepareStubs(items);
      return Array.from({ length: 50 }, (_, run) => {
        const from = performance.now();
        search.searchStubs(items, { text: ['amber', 'har', 'slow st', '199', 'none'][run % 5] });
        return performance.now() - from;
      });
    })()`)) as number[];
    return summarise(times);
  });
}

/** How long the Worker and its local database take to answer each read, and nothing else. */
async function reads(instance: Instance, titleId: string) {
  await withBrowser(instance, async () => {});
  const headers = {
    Cookie: `session=${session?.[0]?.value}`,
    Origin: instance.server.origin,
    'Content-Type': 'application/json',
  };
  const listed = (body: object) => ['POST', '/api/stubs/search', JSON.stringify(body)] as const;
  const requests = {
    'stubs, first page': listed({}),
    'stubs, watched': listed({ statuses: ['watched'], order: 'latest' }),
    'stubs, watchlist': listed({ statuses: ['want'] }),
    'stubs, in progress': listed({ statuses: ['watching', 'paused'] }),
    'stubs, words': listed({ text: 'amber har' }),
    'stubs, genre and rating': listed({ genre: 'Drama', minRating: 8 }),
    'stub labels': ['GET', '/api/stubs/labels'],
    'title page': ['GET', `/api/titles/${titleId}`],
    'new seasons': ['POST', '/api/new-seasons/search', '{}'],
    'open suggestions': ['GET', '/api/suggestions/open'],
    'taste rules': ['GET', '/api/taste-rules'],
    changes: ['GET', '/api/changes'],
    preferences: ['GET', '/api/preferences'],
    'last backup': ['GET', '/api/settings/backup'],
    about: ['GET', '/api/about'],
    passkeys: ['GET', '/api/passkeys'],
    'connected apps': ['GET', '/api/connected-apps'],
  } as const;
  const times: Record<string, ReturnType<typeof summarise>> = {};
  for (const [name, [method, path, body]] of Object.entries(requests)) {
    const taken = [];
    for (let run = 0; run < 100; run += 1) {
      const from = performance.now();
      const answer = await instance.server.fetch(path, {
        method,
        headers,
        ...(body !== undefined && { body }),
      });
      await answer.arrayBuffer();
      taken.push(performance.now() - from);
      if (!answer.ok) throw new Error(`${name} was answered with ${answer.status}`);
    }
    times[name] = summarise(taken);
  }
  return times;
}

await prepare();
const instance = await createInstance(startCompressed);
try {
  say(`Seeding ${TITLES} titles`);
  const titleId = await seed(instance.library, TITLES);
  const origin = instance.server.origin;
  const signInReady = (page: Page) => page.getByRole('button', { name: 'Sign in' }).waitFor();
  const results = {
    machine: `${cpus()[0]?.model}, ${cpus().length} cores, ${type()} ${release()}`,
    date: new Date().toISOString().slice(0, 10),
    runs: RUNS,
    titles: TITLES,
    loadBefore: loadavg(),
    sizes: await part('sizes', async () => ({
      signIn: await told(sizes(origin, undefined, signInReady), (found) =>
        sizeRows('sign-in page', found),
      ),
      library: await told(
        sizes(origin, instance, (page) => library(page).waitFor()),
        (found) => sizeRows('library', found),
      ),
    })),
    search: await part('search', search),
    reads: await part('reads', () => reads(instance, titleId)),
    lighthouse: await part('lighthouse', async () => ({
      signIn: await told(audit(`${origin}/`, undefined), (found) =>
        auditRows('sign-in page', found),
      ),
      library: await told(audit(`${origin}/`, instance), (found) => auditRows('library', found)),
    })),
    slowedLcp: await part('slowed', async () => ({
      signIn: await slowedLcp(`${origin}/`, undefined),
      library: await slowedLcp(`${origin}/`, instance),
    })),
    shell: await part('shell', () => repeatVisit(instance)),
    interaction: await part('interaction', () => interact(instance)),
    loadAfter: loadavg(),
  };
  const report = JSON.stringify(results, null, 2);
  const output = process.env['OUTPUT'];
  if (output) writeFileSync(output, report);
  process.stdout.write(`${report}\n`);
} finally {
  await instance.close();
}
