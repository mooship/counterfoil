import type { NewId } from '#application/ports/new-id.ts';

/**
 * Follows RFC 9562. The 12 bits after the time count the IDs made in the same
 * millisecond, because a Worker's clock stands still while it computes, and the
 * changes of one batch must still sort in the order they were made.
 */
export function createUuidV7(source: {
  now: () => number;
  randomBytes: (length: number) => Uint8Array;
}): NewId {
  let lastTime = 0;
  let count = 0;

  return () => {
    const now = source.now();
    count += 1;
    if (now > lastTime || count > 0xfff) {
      // A clock set back must not make new IDs sort before old ones.
      lastTime = Math.max(now, lastTime + 1);
      count = 0;
    }
    const [variant = 0, ...rest] = source.randomBytes(8);
    const random = [0x80 | (variant & 0x3f), ...rest].map((byte) =>
      byte.toString(16).padStart(2, '0'),
    );
    const time = lastTime.toString(16).padStart(12, '0');
    return [
      time.slice(0, 8),
      time.slice(8),
      `7${count.toString(16).padStart(3, '0')}`,
      random.slice(0, 2).join(''),
      random.slice(2).join(''),
    ].join('-');
  };
}
