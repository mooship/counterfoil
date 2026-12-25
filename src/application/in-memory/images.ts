import type { Image, ImageFailureReason, Images } from '../ports/images.ts';

/** For tests. Each address gives an image or fails for a reason, and any other is refused. */
export function createInMemoryImages(
  stored: Readonly<Record<string, Image | ImageFailureReason>> = {},
): Images {
  return {
    async read(address, signal) {
      signal.throwIfAborted();
      const found = stored[address] ?? 'refused_address';
      return typeof found === 'string' ? { ok: false, reason: found } : { ok: true, image: found };
    },
  };
}
