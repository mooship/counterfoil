import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Serves /design for its pictures. The gallery is the client alone, so the Worker that the app's
 * own configuration runs beside it is left out, and with it the need for its runtime.
 */
export default defineConfig({
  plugins: [
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/client/paraglide' }),
    vanillaExtractPlugin(),
    react(),
  ],
  // Found only while the page loads, which would load it a second time.
  optimizeDeps: { include: ['@vanilla-extract/recipes/createRuntimeFn'] },
});
