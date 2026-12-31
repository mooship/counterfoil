import { readFileSync } from 'node:fs';

const text = (name: string) => readFileSync(new URL(`texts/${name}.txt`, import.meta.url), 'utf8');

const mit = (holder: string) =>
  text('MIT').replace('Copyright (c) <year> <copyright holders>', `Copyright (c) ${holder}`);

/** The SPDX standard text of a licence, with its holder named, for a package that ships none. */
export const standardTexts: Record<string, (holder: string) => string> = {
  MIT: mit,
  // The text has no line for the holder.
  'Apache-2.0': (holder) => `Copyright (c) ${holder}\n\n${text('Apache-2.0')}`,
};

/**
 * Installed packages that ship no licence file, and may be given the standard text of the licence
 * that their package.json names, with its author. Each was looked at before it was put here.
 */
export const withoutLicenceFile: ReadonlySet<string> = new Set(['drizzle-orm']);

/**
 * Code of others that a package holds inside its own files. It is not installed, so nothing here
 * can be read from it, and a new version must be looked at again. Taken from the published
 * packages: content-type's own licence file, and for @cfworker/json-schema, which has none, the
 * author in its package.json.
 */
export const heldInside: Record<string, { licence: string; text: () => string }> = {
  '@cfworker/json-schema@4.1.1': {
    licence: 'MIT',
    text: () => mit('Jeremy Danyow'),
  },
  'content-type@1.0.5': { licence: 'MIT', text: () => text('content-type') },
};

/** Files of a package that say in a comment, which the build drops, whose code they began as. */
export const copiedByHand: Record<string, { name: string; licence: string; text: () => string }> = {
  '@tanstack/router-core/dist/esm/qss.js': {
    name: 'qss',
    licence: 'MIT',
    text: () => mit('Luke Edwards luke.edwards05@gmail.com'),
  },
};
