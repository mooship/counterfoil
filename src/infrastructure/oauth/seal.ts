import { isoBase64URL } from '@simplewebauthn/server/helpers';

const algorithm = { name: 'HMAC', hash: 'SHA-256' };

export const newKey = () => isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)));

/**
 * A token with a MAC behind it, which only the holder of the key can make. The library's
 * tokens have no dot.
 */
export async function seal(key: string, token: string): Promise<string> {
  const text = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', text.encode(key), algorithm, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', secret, text.encode(token));
  return `${token}.${isoBase64URL.fromBuffer(new Uint8Array(mac))}`;
}
