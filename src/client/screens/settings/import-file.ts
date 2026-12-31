import {
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
} from '@simplewebauthn/browser';
import type { ImportSummary } from '#api/client-type.ts';
import {
  EXPORT_FORMAT,
  type ExportList,
  exportLists,
  IMPORT_PART_LENGTH,
  MAX_IMPORT_BYTES,
} from '#domain/export-file.ts';
import { m } from '../../paraglide/messages.js';
import { api, ask } from '../../server/api.ts';
import { answered } from '../../server/queries.ts';
import { askFor } from '../../sign-in/passkeys.ts';
import { RequestFailed, send } from '../../sign-in/requests.ts';
import { sendPart, wholeBody } from './send-parts.ts';

const refusal = (message: string) => new RequestFailed({ message });

type Records = Record<ExportList, unknown[]>;

/** Only taken apart here. Whether each piece is right is for the server to say. */
async function readFile(file: File): Promise<{ about: object; records: Partial<Records> }> {
  // The server would keep no more, so nothing larger is read into memory here.
  if (file.size > MAX_IMPORT_BYTES) throw refusal(m.refused_import_too_big());
  const text = await file.text();
  let whole: unknown;
  try {
    whole = JSON.parse(text);
  } catch {
    // Cut off, it still says at its start what it was.
    const wasOurs = text.slice(0, 200).includes(`"${EXPORT_FORMAT}"`);
    throw refusal(wasOurs ? m.refused_import_damaged() : m.refused_import_unknown_file());
  }
  if ((whole as { format?: unknown } | null)?.format !== EXPORT_FORMAT) {
    throw refusal(m.refused_import_unknown_file());
  }
  const fields = whole as Record<string, unknown>;
  const records: Partial<Records> = {};
  for (const list of exportLists) {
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
  for (const list of exportLists) {
    let part: unknown[] = [];
    let length = 0;
    for (const record of records[list] ?? []) {
      const more = JSON.stringify(record).length;
      if (part.length > 0 && length + more > IMPORT_PART_LENGTH) {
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

type Checking = {
  onProgress: (progress: Progress) => void;
  /** From here on the server keeps something, to be forgotten if nothing comes of it. */
  onKept: (id: string) => void;
  signal: AbortSignal;
};

/** Has the server check all of a file, which it keeps beside the library. */
export async function checkFile(file: File, checking: Checking): Promise<CheckedFile> {
  try {
    return await sendFile(file, checking);
  } catch (error) {
    if (!(error instanceof RequestFailed && error.mayPass)) throw error;
    throw refusal(m.import_check_lost());
  }
}

async function sendFile(
  file: File,
  { onProgress, onKept, signal }: Checking,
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
  onKept(id);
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

export const forgetImport = (id: string) => send('DELETE', '/api/import', { id });

const importState = () => answered(ask(api.import.$get()));

type ImportState = Awaited<ReturnType<typeof importState>>;

/**
 * Still waiting beside a library that has something in it, so it was not imported and cannot be.
 * Read before it is forgotten, as the server then has nothing left to tell it by.
 */
const isShutOut = ({ waiting, isLibraryEmpty }: ImportState, id: string) =>
  waiting === id && !isLibraryEmpty;

/** The server alone knows which file became the library, if an answer was lost. */
const isFinished = async (id: string) => (await importState()).finished === id;

/**
 * What became of an import that ended unclear. The server notes which one was done for about a
 * day, and after that a library with something in it says neither that this one was, nor that it
 * was not.
 */
function outcomeOf(
  { finished, isLibraryEmpty }: ImportState,
  id: string,
): 'imported' | 'not imported' | 'unknown' {
  if (finished === id) return 'imported';
  return isLibraryEmpty ? 'not imported' : 'unknown';
}

/** The request was sent, and whether anything came of it is not known. */
export class ImportUnclear extends RequestFailed {
  constructor() {
    super({ message: m.import_unclear() });
  }
}

/** The server was reached and says itself that it failed, as at the daily limit of the free plan. */
const hasFailed = (error: unknown) =>
  error instanceof RequestFailed && error.failure.code === 'internal';

/**
 * Asks for a passkey, and has the file become the library. After a try that ended unclear, the
 * server is first asked what became of that.
 */
export async function finishImport(
  id: string,
  {
    isUnclear,
    onAsked,
    onProved,
  }: { isUnclear: boolean; onAsked: () => void; onProved: () => unknown },
): Promise<'imported' | 'unknown'> {
  if (isUnclear) {
    const state = await importState().catch(() => {
      throw new ImportUnclear();
    });
    if (isShutOut(state, id)) {
      // As the server would answer, without a passkey being asked for to hear it.
      throw new RequestFailed({
        code: 'library_not_empty',
        message: m.refused_library_not_empty(),
      });
    }
    const outcome = outcomeOf(state, id);
    if (outcome === 'unknown') await forgetImport(id).catch(() => {});
    if (outcome !== 'not imported') return outcome;
    onAsked();
  }
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>('/api/import/options', {
    id,
  }).catch((error) => {
    if (!hasFailed(error)) throw error;
    // This try was not begun, but an earlier one may still be under way.
    throw isUnclear ? new ImportUnclear() : refusal(m.import_failed());
  });
  const proof = await startAuthentication({ optionsJSON });
  // Before the request that imports: what is noted here is on the device by then.
  await onProved();
  try {
    await send('POST', '/api/import/finish', { id, proof });
  } catch (error) {
    if (!(error instanceof RequestFailed && error.mayPass)) throw error;
    const isDone = await isFinished(id).catch(() => undefined);
    if (isDone) return 'imported';
    // Without the server's own word that it failed, it may still be at it.
    throw isDone === false && hasFailed(error) ? refusal(m.import_failed()) : new ImportUnclear();
  }
  return 'imported';
}

/** Gives up an import that ended unclear, and tells what had become of it. */
export async function cancelUnclear(id: string) {
  try {
    if (isShutOut(await importState(), id)) {
      // Should this fail, the server forgets it by itself in a day.
      await forgetImport(id).catch(() => {});
      return 'not imported';
    }
    // Before the outcome is read, so that a request still on its way finds nothing to import.
    await forgetImport(id);
    return outcomeOf(await importState(), id);
  } catch {
    throw new ImportUnclear();
  }
}
