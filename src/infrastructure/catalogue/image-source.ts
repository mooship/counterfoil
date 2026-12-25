import type { Image, ImageResult, Images, ImageType } from '#application/ports/images.ts';
import { sha256 } from '../sha-256.ts';
import type { ResponseCache } from './edge-cache.ts';
import type { Clock, Fetch } from './fetch-json.ts';
import { readBytes, unlessAborted } from './read-bytes.ts';
import { isTvmazeImage } from './tvmaze-image.ts';

/*
 * The images that catalogues name, which only TVmaze does (docs/data-sources.md). Its
 * medium size is some tens of kilobytes, so a mebibyte is far more than any should be.
 */
const MAX_BYTES = 1024 * 1024;
/** For the answer and the whole of its body. */
const TIMEOUT_MILLISECONDS = 5000;
/** TVmaze never changes what an address shows. */
const CACHE_SECONDS = 30 * 24 * 60 * 60;
/** For reading the cache, and again for writing to it, so that neither holds up the answer. */
const CACHE_WAIT_MILLISECONDS = 1000;

/** How each kind begins. A null stands for a byte that may be anything. */
const signatures: Record<ImageType, readonly (number | null)[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  // `RIFF`, the length of the file, and `WEBP`.
  'image/webp': [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
};
const types = Object.keys(signatures) as ImageType[];

/** The type that the answer says, if the bytes are of that type too. */
function typeOf(response: Response, bytes: Uint8Array): ImageType | undefined {
  const [said = ''] = (response.headers.get('Content-Type') ?? '').split(';');
  const type = types.find((each) => each === said.trim().toLowerCase());
  const begins = type && signatures[type].every((byte, at) => byte === null || bytes[at] === byte);
  return begins ? type : undefined;
}

/** What an answer must be, whether it comes from the provider or from the cache. */
async function check(response: Response, signal: AbortSignal): Promise<ImageResult> {
  // A redirect is not followed, so it ends here too, wherever it leads.
  if (response.status !== 200) {
    response.body?.cancel().catch(() => {});
    return { ok: false, reason: 'unavailable' };
  }
  const bytes = await readBytes(response, MAX_BYTES, signal);
  if (!bytes) return { ok: false, reason: 'too_large' };
  const type = typeOf(response, bytes);
  return type ? { ok: true, image: { type, bytes } } : { ok: false, reason: 'bad_type' };
}

export function createImageSource(options: {
  fetch: Fetch;
  clock: Clock;
  /** How TVmaze can reach whoever runs this instance, sent in the User-Agent. */
  contactUrl: string;
  /** The app's own origin, under which the cache entries are named. Nothing is served there. */
  origin: string;
  /** Opened at each use, because a Worker may not do so as it starts. */
  openCache: () => Promise<ResponseCache>;
}): Images {
  // Called on its own, because a Worker's `fetch` refuses to be called as a method.
  const { clock, fetch: send, origin, openCache } = options;
  const userAgent = `Counterfoil/0.0 (${new URL(options.contactUrl).href})`;

  async function ask(address: string, caller: AbortSignal): Promise<ImageResult> {
    const timeout = clock.timeout(TIMEOUT_MILLISECONDS);
    const signal = AbortSignal.any([caller, timeout]);
    try {
      const response = await send(address, {
        headers: { 'User-Agent': userAgent, Accept: types.join(', ') },
        redirect: 'manual',
        signal,
      });
      return await check(response, signal);
    } catch {
      caller.throwIfAborted();
      return { ok: false, reason: timeout.aborted ? 'timed_out' : 'unavailable' };
    }
  }

  /** A cache that fails or is slow is passed over. */
  async function kept(key: string, signal: AbortSignal): Promise<Image | undefined> {
    const wait = AbortSignal.any([signal, clock.timeout(CACHE_WAIT_MILLISECONDS)]);
    const find = async () => {
      const response = await (await openCache()).match(key);
      return response && (await check(response, wait));
    };
    try {
      const result = await unlessAborted(find(), wait);
      return result?.ok ? result.image : undefined;
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  }

  /** Only what has passed the checks is kept, so no failure is served again from here. */
  async function keep(key: string, { bytes, type }: Image): Promise<void> {
    const headers = { 'Content-Type': type, 'Cache-Control': `max-age=${CACHE_SECONDS}` };
    const put = async () => (await openCache()).put(key, new Response(bytes, { headers }));
    try {
      await unlessAborted(put(), clock.timeout(CACHE_WAIT_MILLISECONDS));
    } catch {
      // The image is still given to whoever asked.
    }
  }

  return {
    async read(address, signal) {
      signal.throwIfAborted();
      if (!isTvmazeImage(address)) return { ok: false, reason: 'refused_address' };
      const key = new URL(`/image-cache/${await sha256(address)}`, origin).href;
      const cached = await kept(key, signal);
      if (cached) return { ok: true, image: cached };
      const result = await ask(address, signal);
      if (result.ok) await keep(key, result.image);
      return result;
    },
  };
}
