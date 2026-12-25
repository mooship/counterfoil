import type { ExportKind } from '#domain/library-export.ts';
import { type ExportPorts, exportFiles } from './files.ts';

/**
 * How much a part holds, or a little more. The Worker only passes the text on, and that takes
 * a few of the 10 ms of CPU time that a request has (SPEC.md 17.1). With one row more, however
 * long, it is also far below the 2,000,000 bytes that D1 allows for one value.
 */
export const PART_BYTES = 200_000;

/** Where a part begins. It names rows and holds nothing of them. */
export type ExportPlace = {
  /** The mark of the library as the first part was read. */
  mark: string;
  section: number;
  after: string;
};

/**
 * One part of a file. The parts, one after another, are the file, and the last has no `next`.
 * They are read at different moments, so before the last is given the library must be as it was
 * before the first. If not, all of them are void, as the file could contradict itself.
 */
export async function readExportPart(
  ports: ExportPorts,
  kind: ExportKind,
  from: ExportPlace | undefined,
  partBytes = PART_BYTES,
): Promise<{ text: string; next: ExportPlace | null } | 'library_changed'> {
  const { copy } = ports;
  const { opening, sections, closing } = exportFiles[kind];
  const mark = from?.mark ?? (await copy.readMark());
  let after = from?.after ?? '';
  let text = from ? '' : (await opening(ports)) + (sections[0]?.heading ?? '');
  let bytes = 0;

  for (let index = from?.section ?? 0; index < sections.length; index += 1) {
    if (index !== (from?.section ?? 0)) text += sections[index]?.heading ?? '';
    for (;;) {
      if (bytes >= partBytes) return { text, next: { mark, section: index, after } };
      const piece = await sections[index]?.read(copy, after, partBytes - bytes);
      if (!piece) break;
      text += piece.text;
      bytes += piece.bytes;
      after = piece.last;
    }
    after = '';
  }

  if ((await copy.readMark()) !== mark) return 'library_changed';
  return { text: text + closing, next: null };
}
