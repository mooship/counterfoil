/*
 * The app as it is installed, against the built Worker in a browser that lets the service worker
 * run. Called from the tests of the production build, which alone may build. What runs in the page
 * is written as text, as coverage would otherwise count it, with counters that the page lacks.
 */
import { once } from 'node:events';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { addVirtualAuthenticator } from '../sign-in/virtual-authenticator.ts';
import { createD1Storage } from '../storage/storage-under-test.ts';
import { nextBuild, serveOnThisComputer } from './behind.ts';

/** As coming back to the app tells it. */
const comeBack = "document.dispatchEvent(new Event('visibilitychange'))";

export function testTheInstalledApp(
  built: () => BuildOutputWorker,
  values: Record<string, string>,
) {
  describe('the installed app', () => {
    let browser: Browser;
    let server: Awaited<ReturnType<typeof serveOnThisComputer>>;
    let page: Page;
    const problems: string[] = [];

    const file = (path: string) => readFileSync(join(built().assetsDir ?? '', path), 'utf8');
    const precached = (): string[] =>
      JSON.parse(/const PRECACHE = (\[.*\]);/.exec(file('sw.js'))?.[1] ?? '[]');
    const cached = () =>
      page.evaluate<Record<string, string[]>>(`(async () => {
        const all = {};
        for (const name of await caches.keys()) {
          const keys = await (await caches.open(name)).keys();
          all[name] = keys.map(({ url }) => new URL(url).pathname + new URL(url).search);
        }
        return all;
      })()`);
    const open = (path: string) => page.goto(`${server.origin}${path}`);
    const heading = (name: string) => page.getByRole('heading', { level: 1, name, exact: true });

    /**
     * Deploys the build that follows, has the open app come back, and waits until its worker
     * waits to be let in. "Update ready" alone may be said of a build before it.
     */
    async function deploy() {
      server.deployNext();
      await page.evaluate(`new Promise((resolve) => {
        navigator.serviceWorker.getRegistration().then((registration) => {
          registration.addEventListener('updatefound', () => {
            const next = registration.installing;
            next.addEventListener('statechange', () => next.state === 'installed' && resolve());
          });
          ${comeBack};
        });
      })`);
      await page.getByText('Update ready').waitFor();
    }

    beforeAll(async () => {
      server = await serveOnThisComputer(built(), values);
      browser = await chromium.launch();
      page = await (await browser.newContext()).newPage();
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(message.text());
      });
      // What the content policy refuses, a second Trusted Types policy among it.
      await page.addInitScript({
        content: `addEventListener('securitypolicyviolation', (event) => {
          console.error(event.violatedDirective + ' refused ' + event.blockedURI + ' ' + event.sample);
        });`,
      });
      await addVirtualAuthenticator(page);
      await open('/setup');
      await page.getByLabel('Setup token').fill(values['SETUP_TOKEN'] ?? '');
      await page.getByLabel('Name for this passkey').fill('Test phone');
      await page.getByRole('button', { name: 'Add passkey' }).click();
      await page.getByRole('link', { name: 'Go to sign in' }).click();
      const DB = await server.database();
      const { add, update } = createUseCases({
        ...createD1Storage(DB),
        newId: createUuidV7({
          now: Date.now,
          randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
        }),
        now: () => new Date(),
        hash: sha256,
        configuredTimeZone: 'UTC',
      });
      const owner = {
        actor: 'owner',
        clientId: null,
        clientName: null,
        begunAt: new Date(0),
      } as const;
      await add({ kind: 'film', name: 'Invented Lantern', year: 1998 }, owner);
      const titleId = await DB.prepare('SELECT id FROM titles').first('id');
      // Only a title with something said of it has a stub.
      await update([{ titleId, status: 'watching' }], owner);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      // Not `waitForFunction`, which the content policy refuses to run from text.
      await page.evaluate(`new Promise((resolve) => {
        if (navigator.serviceWorker.controller) resolve();
        else navigator.serviceWorker.addEventListener('controllerchange', () => resolve());
      })`);
    }, 30_000);

    afterAll(async () => {
      await browser.close();
      await server.close();
    });

    test('keeps the files of the app and nothing else, however the app is used', async () => {
      for (const [link, title] of [
        ['Up next', 'Up next'],
        ['Add', 'Add'],
        ['Settings', 'Settings'],
        ['Activity', 'Activity'],
      ] as const) {
        await page
          .getByRole('link', { name: new RegExp(`^${link}`) })
          .first()
          .click();
        await heading(title).waitFor();
      }
      await open('/');
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      // Counted by the server, only once it is asked for.
      const counted = page.waitForResponse('**/api/stubs/labels');
      await page.getByRole('button', { name: 'Filters' }).click();
      await counted;
      await page.keyboard.press('Escape');

      const all = await cached();
      expect(Object.keys(all)).toHaveLength(1);
      expect(Object.values(all)[0]?.toSorted()).toEqual(precached().toSorted());
      expect(precached().filter((path) => !/^\/(assets\/|theme\.js$|$)/.test(path))).toEqual([]);
      expect(precached().some((path) => /archivo-latin-.*\.woff2$/.test(path))).toBe(true);
    }, 30_000);

    test.for(['/', '/up-next', '/add', '/settings', '/settings/passkeys', '/titles/example'])(
      '%s opens from what is kept',
      async (path) => {
        const response = await open(path);

        expect(response?.fromServiceWorker()).toBe(true);
        expect(await response?.text()).toContain('<div id="root">');
      },
    );

    test.for([
      '/api/sessions',
      '/api/auth/missing',
      '/mcp',
      '/authorize?client_id=example',
      '/setup',
      '/health',
      '/.well-known/oauth-authorization-server',
      '/cdn-cgi/trace',
      '/token',
      '/register',
      '/manifest.webmanifest',
      '/robots.txt',
      '/llms.txt',
    ])('%s is left to the server', async (path) => {
      const other = await page.context().newPage();

      const response = await other.goto(`${server.origin}${path}`);

      expect(response?.fromServiceWorker()).toBe(false);
      await other.close();
    });

    test('the choice of theme also colours the bar above the app, from the first paint', async () => {
      await open('/settings');
      await page.getByText('Dark', { exact: true }).click();
      await page.reload();

      const metas = await page.locator('meta[name="theme-color"]').all();
      const media = await Promise.all(metas.map((meta) => meta.getAttribute('media')));

      expect(media).toEqual(['not all', 'all']);
      await page.getByText('Automatic', { exact: true }).click();
    });

    test('after a deployment an open app still works, and takes the new version when asked', async () => {
      await open('/');
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      await page.evaluate("document.documentElement.dataset.loaded = 'before'");
      // A second tab, which is not asked to update and stays on the old build.
      const other = await page.context().newPage();
      await other.goto(`${server.origin}/`);
      await other.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      // Two deployments before anything is accepted, the first of which is never let in.
      await deploy();
      await deploy();

      // Code of the old build that was not yet fetched, and is gone from the server.
      await page.getByRole('link', { name: 'Invented Lantern' }).click();
      await heading('Invented Lantern').waitFor();
      expect(await page.locator('html').getAttribute('data-loaded')).toBe('before');

      const reloaded = page.waitForEvent('load');
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await reloaded;
      expect(await page.locator('html').getAttribute('data-loaded')).toBeNull();

      await heading('Invented Lantern').waitFor();
      expect(await page.locator('script[type="module"]').getAttribute('src')).toMatch(
        /^\/assets\/next-/,
      );
      // What the other tab has not yet fetched is still there for it.
      await other.getByRole('link', { name: 'Invented Lantern' }).click();
      await other.getByRole('heading', { level: 1, name: 'Invented Lantern' }).waitFor();
      await other.close();
    }, 30_000);

    test('once one window is open, a new version leaves only its own files', async () => {
      await open('/');
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      await deploy();
      const reloaded = page.waitForEvent('load');
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await reloaded;
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();

      const count = async () => Object.keys(await cached()).length;
      // The old files go after the new worker has taken over, which the reload does not wait for.
      await expect.poll(count, { timeout: 10_000 }).toBe(1);
    }, 30_000);

    test('a version whose files cannot all be had is dropped, and the one in use stays', async () => {
      const before = await cached();
      const broken = nextBuild(built().assetsDir ?? '');
      rmSync(globSync(`${broken}/assets/*.woff2`)[0] ?? '');
      server.deployNext(broken);

      const state = await page.evaluate(`new Promise((resolve) => {
        navigator.serviceWorker.getRegistration().then((registration) => {
          registration.addEventListener('updatefound', () => {
            const next = registration.installing;
            next.addEventListener('statechange', () => resolve(next.state));
          });
          registration.update();
        });
      })`);

      expect(state).toBe('redundant');
      expect(await cached()).toEqual(before);
    }, 30_000);

    test.for(['/', '/settings'])(
      '%s opens without a connection, with what was kept on the device',
      async (path) => {
        await page.context().setOffline(true);

        const response = await open(path);

        expect(response?.fromServiceWorker()).toBe(true);
        if (path === '/') await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
        else await heading('Settings').waitFor();
        await page.context().setOffline(false);
      },
    );

    test('with nothing kept, says without a connection that the server cannot be reached', async () => {
      await page.evaluate(`new Promise((resolve) => {
        const emptied = indexedDB.open('counterfoil');
        emptied.onsuccess = () => {
          const transaction = emptied.result.transaction(['library', 'changes'], 'readwrite');
          transaction.objectStore('library').clear();
          transaction.objectStore('changes').clear();
          transaction.oncomplete = () => resolve(emptied.result.close());
        };
      })`);
      await page.context().setOffline(true);

      const response = await open('/');

      expect(response?.fromServiceWorker()).toBe(true);
      await page.getByRole('button', { name: 'Try again' }).waitFor();
      expect(await heading('The server cannot be reached').count()).toBe(1);
      await page.context().setOffline(false);
    });

    test.for([
      ['light', 'rgb(255, 255, 255)'],
      ['dark', undefined],
    ] as const)(
      'a device that was signed in has the outline of the bar before the scripts, in the %s theme',
      async ([colorScheme, surface]) => {
        const context = await browser.newContext({ serviceWorkers: 'block', colorScheme });
        await context.addInitScript("localStorage.setItem('signed-in', 'yes')");
        const early = await context.newPage();
        // The app never comes, so the page stays as it was first drawn.
        await early.route('**/assets/*.js', (route) => route.abort());
        const outline = async (path: string) => {
          await early.goto(`${server.origin}${path}`);
          return early.evaluate<{ content: string; position: string; colour: string }>(
            `(({ content, position, backgroundColor }) => ({ content, position, colour: backgroundColor }))(
              getComputedStyle(document.getElementById('root'), '::before'))`,
          );
        };

        const drawn = await outline('/');

        expect(drawn).toMatchObject({ content: '""', position: 'fixed' });
        const background = await early.evaluate<string>(
          'getComputedStyle(document.body).backgroundColor',
        );
        expect(drawn.colour).not.toBe(background);
        if (surface) expect(drawn.colour).toBe(surface);
        else expect(drawn.colour).not.toBe('rgb(255, 255, 255)');
        for (const path of ['/setup', '/authorize?client_id=example']) {
          expect(await outline(path)).toMatchObject({ content: 'none' });
        }
        await context.close();
      },
    );

    // Last of those that need the worker.
    test('the worker that ADR 6 gives for switching off removes itself and what it kept', async () => {
      await open('/');
      await page.getByRole('link', { name: 'Invented Lantern' }).waitFor();
      const adr = readFileSync('docs/adr/0006-hand-written-service-worker.md', 'utf8');
      const off = nextBuild(built().assetsDir ?? '');
      writeFileSync(join(off, 'sw.js'), /```js\n([\s\S]*?)```/.exec(adr)?.[1] ?? '');
      server.deployNext(off);

      await page.evaluate(
        'navigator.serviceWorker.getRegistration().then((registration) => registration.update())',
      );

      const left = () =>
        page.evaluate(`Promise.all([navigator.serviceWorker.getRegistrations(), caches.keys()])
          .then(([registrations, names]) => registrations.length + names.length)`);
      await expect.poll(left, { timeout: 10_000 }).toBe(0);
    }, 30_000);

    test('nothing was refused by the content policy, and nothing failed', () => {
      // Asking a server that was not there for a page is reported by Chromium itself.
      expect(problems.filter((problem) => !/Failed to load resource/.test(problem))).toEqual([]);
    });
  });

  test('a server that failed to answer says so when it is closed', async () => {
    const server = await serveOnThisComputer(built(), values);
    const database = await server.database();
    await database.prepare('ALTER TABLE sessions RENAME TO elsewhere').run();
    await fetch(`${server.origin}/api/passkeys`, { headers: { Cookie: 'session=unknown' } });
    // A deployment without its page, which cannot be read.
    server.deployNext(mkdtempSync(join(tmpdir(), 'no-build-')));
    await expect(fetch(`${server.origin}/`)).rejects.toThrow();

    await expect(server.close()).rejects.toThrow(/500 GET \/api\/passkeys.*ENOENT/s);
  });

  test('a request that the browser gave up is no failure of the server', async () => {
    const server = await serveOnThisComputer(built(), values);
    const socket = connect(Number(new URL(server.origin).port), 'localhost');
    // The server says to go on once it has begun on the request.
    socket.write(
      'POST /api/auth/sign-in HTTP/1.1\r\nHost: localhost\r\n' +
        'Content-Length: 10\r\nExpect: 100-continue\r\n\r\n',
    );
    await once(socket, 'data');
    socket.destroy();

    await expect(server.close()).resolves.toBeUndefined();
  });

  test('the manifest and the page name icons that are built, and the colours of the themes', async () => {
    const assets = built().assetsDir ?? '';
    const png = (path: string) => readFileSync(join(assets, path));
    const sizeOf = (path: string) => {
      const header = png(path);
      // Width, height and colour type, of which 2 has no transparency.
      return [header.readUInt32BE(16), header.readUInt32BE(20), header[25]];
    };
    const html = readFileSync(join(assets, 'index.html'), 'utf8');
    const bgOf = (theme: string) =>
      /\bbg: '(#\w+)'/.exec(readFileSync(`src/client/design/themes/${theme}.ts`, 'utf8'))?.[1];
    const server = await serveOnThisComputer(built(), values);
    const { icons, theme_color, background_color } = (await (
      await fetch(`${server.origin}/manifest.webmanifest`)
    ).json()) as { icons: { src: string; sizes: string }[] } & Record<string, string>;
    await server.close();

    for (const { src, sizes } of icons) expect(sizeOf(src).slice(0, 2).join('x')).toBe(sizes);
    expect(sizeOf('apple-touch-icon.png')).toEqual([180, 180, 2]);
    // A header of 6 bytes, then 16 for each picture: its width, height and where its PNG is.
    const ico = png('favicon.ico');
    const pictures = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const entry = ico.subarray(6 + index * 16);
      const at = entry.readUInt32LE(12);
      return [entry[0], entry[1], ico.readUInt32BE(at + 16), ico.readUInt32BE(at + 20)];
    });
    expect(pictures).toEqual([16, 32, 48].map((size) => [size, size, size, size]));
    expect(png('icon.svg').toString()).toContain('prefers-color-scheme: dark');
    expect([theme_color, background_color]).toEqual([bgOf('light'), bgOf('light')]);
    expect(
      [...html.matchAll(/name="theme-color" content="([^"]+)"/g)].map(([, hex]) => hex),
    ).toEqual([bgOf('light'), bgOf('dark')]);
  });
}
