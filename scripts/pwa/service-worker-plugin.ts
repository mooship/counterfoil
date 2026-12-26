import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { pagePolicy } from '../../src/api/security-headers.ts';
import { shellPaths } from '../../src/client/pwa/shell-paths.ts';

/**
 * Writes sw.js with the names of what this build made: the page, its scripts and styles, which
 * hold the messages, and the font. All of them, so that an app left open over a deployment can
 * still fetch what it had not yet needed.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    applyToEnvironment: ({ name }) => name === 'client',
    generateBundle: {
      // After the page is in the bundle.
      order: 'post',
      handler(_, bundle) {
        const built = Object.keys(bundle)
          .filter((file) => /\.(js|css|woff2)$/.test(file))
          .toSorted()
          .map((file) => `/${file}`);
        const precache = ['/', '/theme.js', ...built];
        const worker = readFileSync('src/client/pwa/service-worker.js', 'utf8');
        const page = bundle['index.html'];
        // A build of something else, as a test of the compiler makes, has no app to keep.
        if (page?.type !== 'asset') return;
        // What has no hash in its name is hashed here, so that a change to it makes a new worker.
        const version = createHash('sha256')
          .update(JSON.stringify(precache))
          .update(page.source)
          .update(readFileSync('public/theme.js'))
          // A kept page keeps the headers it came with, so other headers need another worker.
          .update(readFileSync('public/_headers'))
          .update(pagePolicy(process.env['WEB_ANALYTICS'] === 'on'))
          .update(worker)
          .update(String(shellPaths))
          .digest('hex')
          .slice(0, 16);
        const written = [
          `const VERSION = '${version}';`,
          `const PRECACHE = ${JSON.stringify(precache)};`,
          `const SCREENS = ${shellPaths};`,
        ];
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `${written.join('\n')}\n${worker}`,
        });
      },
    },
  };
}
