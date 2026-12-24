import type { KVNamespace } from '@cloudflare/workers-types';

/** As much of KV as the OAuth library uses, on the test's clock, with every write noted. */
export function createMemoryKv(now: () => number) {
  const entries = new Map<string, { value: string; expiresAt: number }>();
  const writes: string[] = [];
  const read = (key: string) => {
    const entry = entries.get(key);
    return entry && entry.expiresAt > now() ? entry.value : null;
  };
  const kv = {
    async get(key: string, options?: { type?: string }) {
      const value = read(key);
      return value !== null && options?.type === 'json' ? JSON.parse(value) : value;
    },
    async put(
      key: string,
      value: string,
      { expiration, expirationTtl }: { expiration?: number; expirationTtl?: number } = {},
    ) {
      const seconds = expirationTtl ?? (expiration ?? Number.POSITIVE_INFINITY) - now() / 1000;
      if (seconds < 59) throw new Error('KV needs an expiry of at least 60 seconds');
      writes.push(key);
      entries.set(key, { value, expiresAt: now() + seconds * 1000 });
    },
    async delete(key: string) {
      writes.push(key);
      entries.delete(key);
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      const keys = [...entries.keys()].filter((key) => key.startsWith(prefix) && read(key));
      return { keys: keys.map((name) => ({ name })), list_complete: true };
    },
  };
  return { kv: kv as unknown as KVNamespace, writes, keys: () => [...entries.keys()].filter(read) };
}
