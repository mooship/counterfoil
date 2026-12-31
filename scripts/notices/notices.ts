import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { z } from 'zod';
import {
  copiedByHand,
  heldInside,
  standardTexts,
  withoutLicenceFile,
} from './without-licence-file.ts';

/** The licences that code under AGPL-3.0 may be shipped with. Anything else stops the build. */
const compatible: ReadonlySet<string> = new Set([
  '0BSD',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'ISC',
  'MIT',
  'MIT-0',
  // For fonts, which stay under it, as files of their own.
  'OFL-1.1',
]);

/**
 * Modules that a build tool makes up, and whose code it is. The Worker's entry is left without
 * one, as it only exports ours again.
 */
const madeByTools: Record<string, string | undefined | null> = {
  '\0rolldown/runtime.js': 'rolldown',
  '\0vite/preload-helper.js': 'vite',
  '\0virtual:cloudflare/worker-entry': null,
};

/** The subsets that scripts/make-fonts.ts cuts out of the typeface. */
const subsets = /^src\/client\/design\/fonts\/archivo-[\w-]+\.woff2$/;

const ownFiles = /^(?:src|messages|public)\/|^(?:index\.html|package\.json)$/;
const fontFile = /\.(?:woff2?|ttf|otf|eot)$/;
/** How the bundler of a package marks where the code that it took in came from. */
const tookIn = /^\/\/#region \S*node_modules\/\S+$/gm;
const licenceFile = /^(?:licen[cs]e|copying)/i;
const noticeFile = /^(?:notice|copyright|third[-_]?party)/i;

const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  license: z.string().optional(),
  author: z.union([z.string(), z.object({ name: z.string() })]).optional(),
});

type Notice = { name: string; version: string; licence: string; texts: string[] };

/**
 * One plain text with the notices of all other people's code and fonts among `shipped`: the
 * modules and the sources of the assets that a build put into what it made. It throws if any of
 * them cannot be told, has no text, or has a licence that may not be shipped.
 */
export function thirdPartyNotices(root: string, shipped: Iterable<string>): string {
  const faults: string[] = [];
  const folders = new Set<string>();
  const notices = new Map<string, Notice>();

  const add = (notice: Notice) => {
    const id = `${notice.name} ${notice.version}`;
    if (!compatible.has(notice.licence)) {
      faults.push(`${id} is under ${notice.licence}, which is not on the list`);
    }
    notices.set(id, notice);
  };

  // A tool that is not a dependency of the app is found beside Vite, which brings it.
  const installed = (name: string) =>
    name === 'rolldown'
      ? join(realpathSync(join(root, 'node_modules/vite')), '../rolldown')
      : join(root, 'node_modules', name);

  const addHeldInside = (code: string) => {
    for (const [mark] of code.matchAll(tookIn)) {
      // As pnpm names the folders, which is where the version is.
      const [, version = '?', name] =
        /\.pnpm\/[^/]+?@([^/_]+)[^/]*\/node_modules\/(@[^/]+\/[^/]+|[^/]+)/.exec(mark) ?? [];
      const known = heldInside[`${name}@${version}`];
      if (name && known) {
        add({ name, version, licence: known.licence, texts: [known.text()] });
      } else {
        faults.push(`${name ?? mark} ${version} is inside another package, and has no text here`);
      }
    }
  };

  for (const id of shipped) {
    if (id.startsWith('\0')) {
      const tool = madeByTools[id];
      if (tool) folders.add(installed(tool));
      else if (tool !== null) faults.push(`Nothing says whose code ${id.slice(1)} is`);
      continue;
    }
    const file = resolve(root, id.replace(/\?.*$/, ''));
    const at = file.lastIndexOf('/node_modules/');
    if (at >= 0) {
      const inPackages = file.slice(at + '/node_modules/'.length);
      const [first, second] = inPackages.split('/');
      const name = first?.startsWith('@') ? `${first}/${second}` : `${first}`;
      folders.add(join(file.slice(0, at), 'node_modules', name));
      const copied = copiedByHand[inPackages];
      if (copied) {
        const { licence, text } = copied;
        add({ name: copied.name, version: `in ${name}`, licence, texts: [text()] });
      }
      if (/\.[cm]?js$/.test(file)) addHeldInside(readFileSync(file, 'utf8'));
      continue;
    }
    const own = relative(root, file);
    if (subsets.test(own)) folders.add(installed('@fontsource-variable/archivo'));
    else if (!ownFiles.test(own) || fontFile.test(own)) {
      faults.push(`Nothing says whose ${own} is`);
    } else if (own.startsWith('src/client/paraglide/')) {
      // The compiler writes its own code there, beside the messages.
      folders.add(installed('@inlang/paraglide-js'));
    }
  }

  for (const folder of folders) {
    const manifest = manifestSchema.parse(
      JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')),
    );
    const { name, version, license: licence = 'no licence', author } = manifest;
    const files = readdirSync(folder).toSorted();
    const read = (pattern: RegExp) =>
      files
        .filter((file) => pattern.test(file))
        // Vite's file goes on with the licences of what is inside Vite, which does not ship.
        .map((file) => readFileSync(join(folder, file), 'utf8').split(/^# Licenses of bundled/m)[0])
        .map((text = '') => text.trim());
    const texts = read(licenceFile);
    if (texts.length === 0) {
      const standard = standardTexts[licence];
      const holder = typeof author === 'string' ? author : author?.name;
      if (!(withoutLicenceFile.has(name) && standard)) {
        faults.push(`${name} ${version} has no licence file`);
      } else if (!holder) {
        faults.push(`${name} ${version} names no author`);
      } else {
        texts.push(standard(holder).trim());
      }
    }
    add({ name, version, licence, texts: [...texts, ...read(noticeFile)] });
  }

  if (faults.length > 0) {
    throw new Error(`The notices of what ships cannot be made:\n${faults.join('\n')}`);
  }
  const rule = `\n\n${'='.repeat(72)}\n\n`;
  const sections = [...notices.keys()].toSorted().map((id) => {
    const { licence, texts } = notices.get(id) as Notice;
    return `${id}\nLicence: ${licence}\n\n${texts.join('\n\n')}`;
  });
  const head =
    "Notices of other people's code and fonts that this copy of Counterfoil ships with.\n" +
    'Counterfoil itself is licensed under AGPL-3.0-only, and its source is at /source.';
  return `${[head, ...sections].join(rule).replaceAll('\r\n', '\n')}\n`;
}
