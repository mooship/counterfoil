import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import babel from '@rolldown/plugin-babel';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { pagePolicy } from './src/api/security-headers.ts';

/**
 * The same paths that wrangler.jsonc sends to the Worker first, and /assets, because the pages
 * at /authorize and /privacy are made of the built app.
 */
export const devProxy = Object.fromEntries(
  [
    '/assets',
    '/api',
    '/mcp',
    '/authorize',
    '/token',
    '/register',
    '/.well-known',
    '/healthz',
    '/privacy',
  ].map((path) => [path, 'http://localhost:8787']),
);

/**
 * The app's screens are plain files, so the build writes their content policy, from
 * WEB_ANALYTICS in its own environment, which must be what the Worker is then given. With
 * analytics on, the screens' policy goes on every file, and /setup takes it off again for the
 * strict one, as two would both hold and block the script. Not the other way about: the rules
 * apply in the order of their paths, where `/` comes before `/*` and so could take nothing off.
 */
function screenPolicy(): Plugin {
  let outDir = '';
  const setting = process.env['WEB_ANALYTICS'] ?? 'off';
  const line = (webAnalytics: boolean) => `Content-Security-Policy: ${pagePolicy(webAnalytics)}`;
  return {
    name: 'screen-policy',
    apply: 'build',
    configResolved({ root, build }) {
      if (setting !== 'on' && setting !== 'off') {
        throw new Error('WEB_ANALYTICS must be "on" or "off"');
      }
      outDir = resolve(root, build.outDir);
    },
    closeBundle() {
      if (setting === 'off') return;
      const file = join(outDir, '_headers');
      const [all, setup, ...more] = readFileSync(file, 'utf8').split('\n/setup\n');
      if (!all?.includes(line(false)) || setup === undefined || more.length > 0) {
        throw new Error('public/_headers is not as the build expects');
      }
      const strict = `  ! Content-Security-Policy\n  ${line(false)}\n`;
      writeFileSync(file, `${all.replace(line(false), line(true))}\n/setup\n${strict}${setup}`);
    },
  };
}

export default defineConfig({
  plugins: [
    screenPolicy(),
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/client/paraglide' }),
    vanillaExtractPlugin(),
    react(),
    // A component the compiler cannot handle stops the build instead of being skipped.
    babel({ presets: [reactCompilerPreset({ panicThreshold: 'all_errors' })] }),
  ],
  build: { outDir: 'dist/client' },
  // Under Vitest there is none, so that nothing in a test can reach a server on this machine.
  server: { proxy: process.env['VITEST'] ? {} : devProxy },
});
