import { LONGEST_PASSKEY_NAME } from '#domain/passkey-name.ts';
import { m } from '../paraglide/messages.js';

/** Checked here as well, because a device asked for a passkey makes one, wanted or not. */
export function problemWithName(name: string): string | undefined {
  const { length } = name.normalize('NFC').trim();
  if (length === 0) return m.setup_name_missing();
  return length > LONGEST_PASSKEY_NAME
    ? m.setup_name_too_long({ count: LONGEST_PASSKEY_NAME })
    : undefined;
}
