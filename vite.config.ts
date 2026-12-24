import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { reactCompilerOptions } from './scripts/react-compiler.ts';

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset(reactCompilerOptions)] })],
  build: { outDir: 'dist/client' },
});
