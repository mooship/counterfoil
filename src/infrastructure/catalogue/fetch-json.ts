import type { z } from 'zod';
import {
  CatalogueError,
  type CatalogueFailureReason,
} from '#application/ports/catalogue-provider.ts';
import type { ProviderId } from '#domain/catalogue.ts';
import { readBytes } from './read-bytes.ts';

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

/** What can be wrong with one answer. */
type Trouble =
  | 'limited'
  | 'unavailable'
  | 'timed_out'
  /** Any status that says that the request itself is at fault, such as a User-Agent not liked. */
  | 'refused'
  | 'too_large'
  | 'not_json'
  | 'wrong_shape';

/**
 * All that is logged of an answer that could not be used. It holds nothing of the question,
 * the address or the answer, as those say what the owner looks for.
 */
export type CatalogueTrouble = {
  catalogue: ProviderId;
  /** Null if there was no answer. */
  status: number | null;
  trouble: Trouble;
};

const ATTEMPT_MILLISECONDS = 5000;
const FIRST_BACKOFF_MILLISECONDS = 1000;
const MAX_ATTEMPTS = 3;
const REASONS: Record<Trouble, CatalogueFailureReason> = {
  limited: 'rate_limited',
  unavailable: 'unavailable',
  timed_out: 'timed_out',
  refused: 'bad_response',
  too_large: 'bad_response',
  not_json: 'bad_response',
  wrong_shape: 'bad_response',
};
const PASSING_STATUSES = new Set([502, 503, 504]);
/** The Action API can say in a success that it was asked too much, as a code in this header. */
const API_ERROR = 'MediaWiki-API-Error';
const LIMITS = /\b(ratelimited|maxlag)\b/;

/**
 * How many times to ask in all. A service under load can break off in the middle of a body or
 * send something else with status 200, which is worth one more try and no more, as a query that
 * takes too long would only do so again. What was refused or is too large stays so.
 */
function attemptsFor(trouble: Trouble, status: number | null): number {
  if (trouble === 'limited') return MAX_ATTEMPTS;
  if (trouble === 'unavailable') return PASSING_STATUSES.has(status ?? 0) ? MAX_ATTEMPTS : 1;
  return trouble === 'not_json' || trouble === 'wrong_shape' ? 2 : 1;
}

function troubleOf({ status, headers }: Response): Trouble | null {
  if (status === 429) return 'limited';
  if (status >= 500) return 'unavailable';
  if (status !== 200) return 'refused';
  return LIMITS.test(headers.get(API_ERROR) ?? '') ? 'limited' : null;
}

/** The one form of date that RFC 9110 lets a server send. */
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Whole seconds or an HTTP date, and null if it is neither. */
function retryAfter(header: string | null, now: number): number | null {
  if (header === null) return null;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const date = HTTP_DATE.test(header) ? Date.parse(header) : Number.NaN;
  return Number.isNaN(date) ? null : Math.max(date - now, 0);
}

/** The parsed body and undefined if it is no JSON, which JSON itself cannot say. */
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
  log: (trouble: CatalogueTrouble) => void;
}): JsonFetcher {
  // Called on its own, because a Worker's `fetch` refuses to be called as a method.
  const { provider, hosts, userAgent, maxBytes, clock, fetch: send, log } = options;

  /** What one request gave: the data, or what is wrong and how long the server says to wait. */
  async function attempt<Schema extends z.ZodType>(
    url: URL,
    schema: Schema,
    { signal: caller, nullIfNotFound = false }: Limits,
    milliseconds: number,
  ) {
    const timeout = clock.timeout(milliseconds);
    const signal = AbortSignal.any([caller, timeout]);
    const failed = (trouble: Trouble, status: number | null, wait: number | null = null) =>
      ({ ok: false, trouble, status, wait }) as const;
    try {
      const response = await send(url.href, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        redirect: 'manual',
        signal,
      });
      const { status, headers } = response;
      const trouble = troubleOf(response);
      if (trouble) {
        response.body?.cancel().catch(() => {});
        if (status === 404 && nullIfNotFound)
          return { ok: true, data: schema.parse(null) } as const;
        return failed(trouble, status, retryAfter(headers.get('Retry-After'), clock.now()));
      }
      const bytes = await readBytes(response, maxBytes, signal);
      if (!bytes) return failed('too_large', status);
      const body = parseJson(new TextDecoder().decode(bytes));
      if (body === undefined) return failed('not_json', status);
      const parsed = schema.safeParse(body);
      return parsed.success
        ? ({ ok: true, data: parsed.data } as const)
        : failed('wrong_shape', status);
    } catch {
      caller.throwIfAborted();
      return failed(timeout.aborted ? 'timed_out' : 'unavailable', null);
    }
  }

  return async (url, schema, limits) => {
    const { signal, deadline } = limits;
    if (url.protocol !== 'https:' || url.port !== '' || !hosts.includes(url.hostname)) {
      throw new Error('Not a catalogue address');
    }
    for (let attempts = 1; ; attempts += 1) {
      signal.throwIfAborted();
      const left = deadline - clock.now();
      if (left <= 0) throw new CatalogueError(provider, 'timed_out');
      const answer = await attempt(url, schema, limits, Math.min(left, ATTEMPT_MILLISECONDS));
      if (answer.ok) return answer.data;
      const { trouble, status } = answer;
      log({ catalogue: provider, status, trouble });
      const wait = answer.wait ?? FIRST_BACKOFF_MILLISECONDS * 2 ** (attempts - 1);
      if (attempts >= attemptsFor(trouble, status) || wait >= deadline - clock.now()) {
        const isBlocked = status === 401 || status === 403;
        throw new CatalogueError(provider, REASONS[trouble], { isBlocked });
      }
      await clock.sleep(wait, signal);
    }
  };
}
