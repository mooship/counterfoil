import { amend, read } from './device.ts';

/** Whose library is on the device: that of the passkey which was last seen to be signed in. */
export type Owner = {
  passkeyId: string;
  /** Whether that session is known to have ended, so that nothing is shown without another. */
  hasEnded: boolean;
};

export const readOwner = () => read<Owner>('changes', 'owner').catch(() => undefined);

export const keepOwner = (owner: Owner) => amend('changes', 'owner', () => owner).catch(() => {});

export const noteEnded = () =>
  amend<Owner | undefined>(
    'changes',
    'owner',
    (owner) => owner && { ...owner, hasEnded: true },
  ).catch(() => {});

type Sessions = { sessions?: { passkeyId: string; isCurrent: boolean }[] };
type Passkeys = { passkeys?: { id: string }[] };

async function get<Body>(path: string): Promise<Body> {
  const response = await fetch(path);
  if (!response.ok) throw new Error('No answer');
  return response.json();
}

/**
 * Whether the library that is signed in to is the one that is on the device, which one address
 * may stop being, as when an instance is set up again. Another passkey of the same owner is no
 * other library, and the server says whether it is that. Throws if it cannot be asked.
 */
export async function isSameLibrary(): Promise<boolean> {
  const { sessions } = await get<Sessions>('/api/sessions');
  const passkeyId = sessions?.find(({ isCurrent }) => isCurrent)?.passkeyId;
  const owner = await readOwner();
  if (passkeyId === undefined || owner?.passkeyId === passkeyId) {
    if (owner?.hasEnded) await keepOwner({ ...owner, hasEnded: false });
    return true;
  }
  const isOurs =
    owner === undefined ||
    (await get<Passkeys>('/api/passkeys')).passkeys?.some(({ id }) => id === owner.passkeyId);
  await keepOwner({ passkeyId, hasEnded: false });
  return isOurs ?? false;
}
