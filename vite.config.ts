import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { cloudflare } from '@cloudflare/vite-plugin';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import babel from '@rolldown/plugin-babel';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type LogLevel, type Plugin } from 'vite';
import { serviceWorker } from './scripts/pwa/service-worker-plugin.ts';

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

export default defineConfig({
  plugins: [
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/client/paraglide' }),
    vanillaExtractPlugin(),
    react(),
    // A component the compiler cannot handle stops the build instead of being skipped.
    babel({ presets: [reactCompilerPreset({ panicThreshold: 'all_errors' })] }),
    worker,
    serviceWorker(),
  ],
  // For a test, which builds and shows only what is wrong.
  logLevel: (process.env['BUILD_LOG_LEVEL'] as LogLevel | undefined) ?? 'info',
  // A deployment would upload the Worker's source map along with it.
  environments: { worker: { build: { sourcemap: false } } },
});
