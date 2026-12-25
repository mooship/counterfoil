import { paraglideVitePlugin } from '@inlang/paraglide-js';
import babel from '@rolldown/plugin-babel';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The same paths that wrangler.jsonc sends to the Worker first, and /assets, because the page
 * at /authorize comes from there and is the built app.
 */
export const devProxy = Object.fromEntries(
  ['/assets', '/api', '/mcp', '/authorize', '/token', '/register', '/.well-known', '/healthz'].map(
    (path) => [path, 'http://localhost:8787'],
  ),
);

export default defineConfig({
  plugins: [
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
