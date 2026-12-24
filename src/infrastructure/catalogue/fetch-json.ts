import type { z } from 'zod';
import {
  CatalogueError,
  type CatalogueFailureReason,
} from '#application/ports/catalogue-provider.ts';
import type { ProviderId } from '#domain/catalogue.ts';

export type Clock = {
  now(): number;
  sleep(milliseconds: number, signal: AbortSignal): Promise<void>;
  /** A signal that aborts once this time has passed. */
  timeout(milliseconds: number): AbortSignal;
};

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** `deadline` is by the clock, and covers every attempt and every wait between them. */
type Limits = {
  signal: AbortSignal;
  deadline: number;
  /** Reads a 404 as `null`, which the schema must allow. It is otherwise a failure. */
  nullIfNotFound?: boolean;
};

export type JsonFetcher = <Schema extends z.ZodType>(
  url: URL,
  schema: Schema,
  limits: Limits,
) => Promise<z.output<Schema>>;

const ATTEMPT_MILLISECONDS = 5000;
const MAX_ATTEMPTS = 3;
const FIRST_BACKOFF_MILLISECONDS = 1000;
const WORTH_ANOTHER_ATTEMPT = new Set([429, 502, 503, 504]);

/** The one form of date that RFC 9110 lets a server send. */
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Whole seconds or an HTTP date, and null if it is neither. */
function retryAfter(header: string | null, now: number): number | null {
  if (header === null) return null;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const date = HTTP_DATE.test(header) ? Date.parse(header) : Number.NaN;
  return Number.isNaN(date) ? null : Math.max(date - now, 0);
}

/** Fails when the signal does, for a body whose stream does not watch it. */
function unlessAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Stops as soon as there is too much, so that no answer is held whole before being refused. */
async function readText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | null> {
  if (Number(response.headers.get('Content-Length')) > maxBytes) return null;
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await unlessAborted(reader.read(), signal);
      if (done) return text + decoder.decode();
      length += value.byteLength;
      if (length > maxBytes) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    // Does nothing to a body read to its end.
    reader.cancel().catch(() => {});
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The one way that a provider is asked for anything: only over HTTPS to its own hosts,
 * for a limited time and size, and with the answer checked.
 */
export function createJsonFetcher(options: {
  provider: ProviderId;
  hosts: readonly string[];
  userAgent: string;
  maxBytes: number;
  clock: Clock;
  fetch: Fetch;
}): JsonFetcher {
  // Called on its own, because a Worker's `fetch` refuses to be called as a method.
  const { provider, hosts, userAgent, maxBytes, clock, fetch: send } = options;
  const failure = (reason: CatalogueFailureReason) => new CatalogueError(provider, reason);

  /** The body, or the status and wait of an answer that was not a success. */
  async function attempt(url: URL, caller: AbortSignal, milliseconds: number) {
    const timeout = clock.timeout(milliseconds);
    const signal = AbortSignal.any([caller, timeout]);
    try {
      const response = await send(url.href, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        redirect: 'manual',
        signal,
      });
      if (response.status !== 200) {
        response.body?.cancel().catch(() => {});
        const wait = retryAfter(response.headers.get('Retry-After'), clock.now());
        return { status: response.status, wait };
      }
      return { status: 200, text: await readText(response, maxBytes, signal) };
    } catch {
      caller.throwIfAborted();
      throw failure(timeout.aborted ? 'timed_out' : 'unavailable');
    }
  }

  return async (url, schema, { signal, deadline, nullIfNotFound = false }) => {
    if (url.protocol !== 'https:' || url.port !== '' || !hosts.includes(url.hostname)) {
      throw new Error('Not a catalogue address');
    }
    for (let attempts = 1; ; attempts += 1) {
      signal.throwIfAborted();
      const left = deadline - clock.now();
      if (left <= 0) throw failure('timed_out');
      const answer = await attempt(url, signal, Math.min(left, ATTEMPT_MILLISECONDS));
      if (answer.status === 200) {
        const parsed = answer.text ? schema.safeParse(parseJson(answer.text)) : null;
        if (!parsed?.success) throw failure('bad_response');
        return parsed.data;
      }
      if (answer.status === 404 && nullIfNotFound) return schema.parse(null);
      const reason =
        answer.status === 429
          ? 'rate_limited'
          : answer.status >= 500
            ? 'unavailable'
            : 'bad_response';
      if (!WORTH_ANOTHER_ATTEMPT.has(answer.status) || attempts === MAX_ATTEMPTS) {
        throw failure(reason);
      }
      const wait = answer.wait ?? FIRST_BACKOFF_MILLISECONDS * 2 ** (attempts - 1);
      if (wait >= deadline - clock.now()) throw failure(reason);
      await clock.sleep(wait, signal);
    }
  };
}
