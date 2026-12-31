import type { Plugin } from 'vite';
import { thirdPartyNotices } from './notices.ts';

/** Where the app serves it, and Settings, About links to it. */
const NOTICES_FILE = 'third-party-notices.txt';

/**
 * Writes the notices of other people's code and fonts from what the build put into its files, for
 * the Worker and the client, so that no list has to be kept by hand. The Worker is built first,
 * and the file goes out with the client.
 */
export function noticesPlugin(): Plugin {
  const shipped = new Map<string, string[]>();
  let root = '';
  return {
    name: 'third-party-notices',
    apply: 'build',
    // One for both builds, or the client's would know nothing of the Worker's.
    sharedDuringBuild: true,
    configResolved(config) {
      root = config.root;
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const { name } = this.environment;
        const found = Object.values(bundle).flatMap((file) =>
          file.type === 'asset'
            ? file.originalFileNames
            : Object.entries(file.modules)
                // Nothing of a module that was left out ships. A style sheet's text goes elsewhere.
                .filter(([id, { renderedLength }]) => renderedLength > 0 || /\.css($|\?)/.test(id))
                .map(([id]) => id),
        );
        shipped.set(name, found);
        // A build of something else, as a test of the compiler makes, has no app to tell of.
        if (name !== 'client' || !bundle['index.html']) return;
        const worker = shipped.get('worker');
        if (!worker) this.error('The Worker was not built before the client, so it is left out');
        this.emitFile({
          type: 'asset',
          fileName: NOTICES_FILE,
          source: thirdPartyNotices(root, [...worker, ...found]),
        });
      },
    },
  };
}
