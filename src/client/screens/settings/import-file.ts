import {
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
} from '@simplewebauthn/browser';
import type { ImportSummary } from '#api/client-type.ts';
import type { ExportList } from '#domain/library-export.ts';
import { m } from '../../paraglide/messages.js';
import { api, ask } from '../../server/api.ts';
import { answered } from '../../server/queries.ts';
import { askFor } from '../../sign-in/passkeys.ts';
import { RequestFailed, send } from '../../sign-in/requests.ts';
import { sendPart, wholeBody } from './send-parts.ts';

/** In the order of the file, in which no list points to a later one. */
const lists: readonly ExportList[] = [
  'titles',
  'stubs',
  'viewings',
  'suggestions',
  'tasteRules',
  'changes',
];

/** What the server would keep at the most, so that nothing larger is read into memory here. */
const MAX_FILE_BYTES = 100_000_000;

/** Of JSON in one request. Checking more than this could take the server too long at once. */
const PART_LENGTH = 45_000;

const refusal = (message: string) => new RequestFailed({ message });

type Records = Record<ExportList, unknown[]>;

/** Only taken apart here. Whether each piece is right is for the server to say. */
async function readFile(file: File): Promise<{ about: object; records: Partial<Records> }> {
  if (file.size > MAX_FILE_BYTES) throw refusal(m.refused_import_too_big());
  const text = await file.text();
  let whole: unknown;
  try {
    whole = JSON.parse(text);
  } catch {
    // Cut off, it still says at its start what it was.
    const wasOurs = text.slice(0, 200).includes('"counterfoil-library"');
    throw refusal(wasOurs ? m.refused_import_damaged() : m.refused_import_unknown_file());
  }
  if ((whole as { format?: unknown } | null)?.format !== 'counterfoil-library') {
    throw refusal(m.refused_import_unknown_file());
  }
  const fields = whole as Record<string, unknown>;
  const records: Partial<Records> = {};
  for (const list of lists) {
    const items = fields[list];
    if (Array.isArray(items)) records[list] = items;
  }
  // Any other list is named but not sent. The server refuses it by its name, or by the version.
  const about = Object.fromEntries(
    Object.entries(fields)
      .filter(([field]) => !Object.hasOwn(records, field))
      .map(([field, value]) => [field, Array.isArray(value) ? [] : value]),
  );
  return { about, records };
}

function* partsOf(records: Partial<Records>) {
  for (const list of lists) {
    let part: unknown[] = [];
    let length = 0;
    for (const record of records[list] ?? []) {
      const more = JSON.stringify(record).length;
      if (part.length > 0 && length + more > PART_LENGTH) {
        yield { list, records: part, length };
        part = [];
        length = 0;
      }
      part.push(record);
      length += more;
    }
    if (part.length > 0) yield { list, records: part, length };
  }
}

/** How much of the file the server has read, from 0 to 1. */
export type Progress = { share: number; isRetrying: boolean };

export type CheckedFile = { id: string; name: string; summary: ImportSummary };

/** Has the server check all of a file, which it keeps beside the library. */
export async function checkFile(
  file: File,
  onProgress: (progress: Progress) => void,
  signal: AbortSignal,
): Promise<CheckedFile> {
  const { about, records } = await readFile(file);
  const parts = [...partsOf(records)];
  const total = parts.reduce((sum, { length }) => sum + length, 0);
  let sent = 0;
  const report = (isRetrying: boolean) =>
    onProgress({ share: total === 0 ? 1 : sent / total, isRetrying });
  const post = async <Answer>(path: string, body: object, read: (from: Response) => Answer) => {
    const answer = await sendPart({ path, body, signal }, read, () => report(true));
    report(false);
    return answer;
  };

  const counts = Object.fromEntries(
    Object.entries(records).map(([list, items]) => [list, items.length]),
  );
  const { id } = await post('/api/import', { about, counts }, (response) =>
    wholeBody<{ id: string }>(response.json()),
  );
  for (const [index, { list, records: some, length }] of parts.entries()) {
    await post('/api/import/part', { id, number: index + 1, list, records: some }, () => {});
    sent += length;
  }
  report(false);
  const summary = await post('/api/import/check', { id }, (response) =>
    wholeBody<ImportSummary>(response.json()),
  );
  signal.throwIfAborted();
  return { id, name: file.name, summary };
}

const readImportState = () => answered(ask(api.import.$get()));

export const forgetImport = () => send('DELETE', '/api/import', {});

/** Asks for a passkey, and has the file become the library. */
export async function finishImport(id: string, onProved: () => void): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>('/api/import/options', {
    id,
  });
  const proof = await startAuthentication({ optionsJSON });
  onProved();
  try {
    await send('POST', '/api/import/finish', { id, proof });
  } catch (error) {
    // Its answer may have been lost, or that of an earlier try. The file goes only as it becomes
    // the library, so a library with something in it and no file waiting means that it was done.
    const now = await readImportState().catch(() => null);
    if (!now || now.isLibraryEmpty || now.isWaiting) throw error;
  }
}
