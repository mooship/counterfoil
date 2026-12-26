import {
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
} from '@simplewebauthn/browser';
import type { ExportKind } from '#domain/library-export.ts';
import { m } from '../../paraglide/messages.js';
import { askFor } from '../../sign-in/passkeys.ts';
import { RequestFailed, send } from '../../sign-in/requests.ts';

const types: Record<ExportKind, string> = { library: 'application/json', viewings: 'text/csv' };

/** The library may change while it is read, and is then read again from the start. */
const READINGS = 3;

/** How far an export has got. The bytes are those of this reading, which begins with none. */
export type Progress = { bytes: number; notice: 'retrying' | 'restarted' | null };

/** How long to wait before each new try at a part. The ticket is good for ten minutes. */
const WAITS_MS = [1_000, 2_000, 4_000];

/**
 * One part. A large library has many, on a phone that may lose its connection for a moment, so
 * one that fails is asked for again. Not what the server refuses, as it would do so again.
 */
async function readPart(body: object, signal: AbortSignal, onRetry: () => void) {
  for (let tries = 0; ; tries += 1) {
    signal.throwIfAborted();
    try {
      const response = await send('POST', '/api/export/part', body);
      const bytes = await response.blob().catch(() => {
        throw new RequestFailed({ message: m.failure_unreachable() }, true);
      });
      return { bytes, next: response.headers.get('Next-Part') };
    } catch (error) {
      const wait = WAITS_MS[tries];
      if (!(error instanceof RequestFailed && error.mayPass) || wait === undefined) throw error;
      onRetry();
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

/**
 * The parts of the file, one after another as the server made them. As bytes and not as text,
 * which would lose the mark that tells a spreadsheet that it is UTF-8.
 */
async function readParts(
  { kind, ticket, isAgain }: { kind: ExportKind; ticket: string; isAgain: boolean },
  onProgress: (progress: Progress) => void,
  signal: AbortSignal,
): Promise<Blob[]> {
  const parts: Blob[] = [];
  let bytes = 0;
  const report = (isRetrying: boolean) =>
    onProgress({ bytes, notice: isRetrying ? 'retrying' : isAgain ? 'restarted' : null });
  report(false);
  let next: string | null = null;
  do {
    const from: object = next === null ? {} : { from: JSON.parse(next) };
    const part = await readPart({ kind, ticket, ...from }, signal, () => report(true));
    parts.push(part.bytes);
    bytes += part.bytes.size;
    report(false);
    next = part.next;
  } while (next !== null);
  return parts;
}

/** Asks for a passkey, and then fetches the file. No progress is told before the check has passed. */
export async function fetchExport(
  kind: ExportKind,
  onProgress: (progress: Progress) => void,
  signal: AbortSignal,
): Promise<File> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>('/api/export/options', {
    kind,
  });
  const proof = await startAuthentication({ optionsJSON });
  const started = await send('POST', '/api/export', { kind, proof });
  const { ticket, fileName } = (await started.json()) as { ticket: string; fileName: string };
  for (let reading = 1; ; reading += 1) {
    try {
      const parts = await readParts({ kind, ticket, isAgain: reading > 1 }, onProgress, signal);
      return new File(parts, fileName, { type: types[kind] });
    } catch (error) {
      const hasChanged = error instanceof RequestFailed && error.failure.code === 'library_changed';
      if (!hasChanged || reading === READINGS) throw error;
    }
  }
}

/** Long enough for a browser to have begun, which one that is told too soon never does. */
const URL_LIFE_MS = 60_000;

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), URL_LIFE_MS);
}

/**
 * Gives the file to the owner. An app on the Home Screen of an iPhone does not simply download:
 * people report a preview over the app, at times with no way back (WebKit bugs 236943 and
 * 275288). There the share sheet can save it to Files. It opens only in answer to a press.
 */
export async function saveFile(file: File): Promise<void> {
  // Only Safari has this, and only an app on the Home Screen has it as true.
  const isOnHomeScreen = (navigator as { standalone?: boolean }).standalone === true;
  if (!isOnHomeScreen || !navigator.canShare?.({ files: [file] })) return download(file);
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    // Closed without choosing anything, which is no failure.
    if ((error as { name?: unknown }).name !== 'AbortError') throw error;
  }
}
