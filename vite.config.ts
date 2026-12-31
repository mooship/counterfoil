import { readFileSync, writeFileSync } from 'node:fs';
import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { cloudflare } from '@cloudflare/vite-plugin';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import babel from '@rolldown/plugin-babel';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type LogLevel, type Plugin } from 'vite';
import { noticesPlugin } from './scripts/notices/notices-plugin.ts';
import { serviceWorker } from './scripts/pwa/service-worker-plugin.ts';
import { pagePolicy, UNCHANGED } from './src/api/security-headers.ts';

/**
 * While developing, Vite puts scripts and styles of its own into the page, which the policy that
 * the Worker sends with /authorize forbids. This lets them in by a nonce, and nothing else.
 */
const nonceForVite: Plugin = {
  name: 'nonce-for-vite',
  apply: 'serve',
  config: () => ({ html: { cspNonce: 'development' } }),
  configureServer(server) {
    server.middlewares.use('/authorize', (_request, response, next) => {
      const writeHead = response.writeHead.bind(response) as (...all: unknown[]) => ServerResponse;
      response.writeHead = (...all: unknown[]) => {
        const headers = all.at(-1) as OutgoingHttpHeaders;
        const policy = headers['content-security-policy'];
        if (typeof policy === 'string') {
          headers['content-security-policy'] = policy.replaceAll(
            /(script|style)-src 'self'/g,
            "$& 'nonce-development'",
          );
        }
        return writeHead(...all);
      };
      next();
    });
  },
};

/** Runs the Worker beside the client, and builds both. Vitest's own server needs none of it. */
const worker = process.env['VITEST']
  ? []
  : [
      nonceForVite,
      cloudflare({
        // Nothing here may reach a real account, even if a binding asks for it one day.
        remoteBindings: false,
        types: { generate: false },
        // Not the usual name, `ssr`, whose settings vanilla-extract changes for a server of its own.
        viteEnvironment: { name: 'worker' },
      }),
    ];

/**
 * The app's screens are plain files, so the build writes their content policy, from
 * WEB_ANALYTICS in its own environment, which must be what the Worker is then given. With
 * analytics on, the screens' policy goes on every file, and /setup takes it off again for the
 * strict one, as two would both hold and block the script. Not the other way about: the rules
 * apply in the order of their paths, where `/` comes before `/*` and so could take nothing off.
 *
 * With analytics off, the screens may not be changed on their way. Otherwise Cloudflare may add
 * its script to them all the same, which the policy then blocks with an error in the console.
 */
function screenPolicy(): Plugin {
  let outDir = '';
  const setting = process.env['WEB_ANALYTICS'] ?? 'off';
  const line = (webAnalytics: boolean) => `Content-Security-Policy: ${pagePolicy(webAnalytics)}`;
  return {
    name: 'screen-policy',
    apply: 'build',
    // The Worker is built beside the client, and has no `_headers`.
    applyToEnvironment: ({ name }) => name === 'client',
    configResolved({ root, environments }) {
      if (setting !== 'on' && setting !== 'off') {
        throw new Error('WEB_ANALYTICS must be "on" or "off"');
      }
      outDir = resolve(root, environments['client']?.build.outDir ?? '');
    },
    closeBundle() {
      if (setting === 'off') return;
      const file = join(outDir, '_headers');
      const [all, setup, ...more] = readFileSync(file, 'utf8').split('\n/setup\n');
      if (
        !all?.includes(line(false)) ||
        !all.includes(UNCHANGED) ||
        setup === undefined ||
        more.length > 0
      ) {
        throw new Error('public/_headers is not as the build expects');
      }
      const strict = `  ! Content-Security-Policy\n  ${line(false)}\n`;
      const screens = all.replace(line(false), line(true)).replace(`, ${UNCHANGED}`, '');
      writeFileSync(file, `${screens}\n/setup\n${strict}${setup}`);
    },
  };
}

/**
 * Names the app's own file and styles in the page, so that they are fetched beside the first
 * script and not after it has run, which on a slow network is a round trip sooner. They carry
 * `data-app`, by which the consent page, which shows none of the app, leaves them out.
 */
const appAhead: Plugin = {
  name: 'app-ahead',
  apply: 'build',
  applyToEnvironment: ({ name }) => name === 'client',
  transformIndexHtml: {
    order: 'post',
    handler(_, { bundle }) {
      const made = Object.keys(bundle ?? {}).filter((file) =>
        file.startsWith('assets/signed-in-app-'),
      );
      // Or a new name would quietly bring the wait back.
      if (made.length !== 2) throw new Error('The app is not one script and one style sheet');
      // And what the app shares with the consent page, or it is a round trip behind the app.
      const shared = made.flatMap((file) => {
        const chunk = bundle?.[file];
        return chunk?.type === 'chunk' ? chunk.imports : [];
      });
      const first = Object.values(bundle ?? {}).flatMap((file) =>
        file.type === 'chunk' && file.isEntry ? file.fileName : [],
      );
      return [...made, ...shared.filter((file) => !first.includes(file))].map((file) => ({
        tag: 'link',
        injectTo: 'head' as const,
        attrs: {
          rel: file.endsWith('.js') ? 'modulepreload' : 'stylesheet',
          crossorigin: true,
          href: `/${file}`,
          'data-app': true,
        },
      }));
    },
  },
};

export default defineConfig({
  plugins: [
    screenPolicy(),
    appAhead,
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/client/paraglide' }),
    vanillaExtractPlugin(),
    react(),
    // A component the compiler cannot handle stops the build instead of being skipped.
    babel({ presets: [reactCompilerPreset({ panicThreshold: 'all_errors' })] }),
    worker,
    serviceWorker(),
    noticesPlugin(),
  ],
  // For a test, which builds and shows only what is wrong.
  logLevel: (process.env['BUILD_LOG_LEVEL'] as LogLevel | undefined) ?? 'info',
  // A deployment would upload the Worker's source map along with it.
  environments: {
    worker: { build: { sourcemap: false } },
    // For browsers from before 2024, which without it only fetch a file or two a moment later.
    client: { build: { modulePreload: { polyfill: false } } },
  },
});
