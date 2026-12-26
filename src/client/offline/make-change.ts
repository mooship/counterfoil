import { createUuidV7 } from '#domain/uuid-v7.ts';
import { type About, type Bodies, type Change, FORM, type Kind } from './change.ts';

const newId = createUuidV7({
  now: Date.now,
  randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
});

export function changeOf<Each extends Kind>(kind: Each, about: About, body: Bodies[Each]) {
  const id = newId();
  const made = {
    ...{ form: FORM, library: '', id, key: id },
    ...{ madeAt: Date.now(), triedAt: null, refusal: null },
  };
  const isNew = kind === 'add' || kind === 'match';
  // TypeScript cannot follow that a kind and its body stay together.
  return {
    ...made,
    about: isNew ? { ...about, titleId: id } : about,
    kind,
    body,
  } as Extract<Change, { kind: Each }>;
}

export const newKey = (): string => newId();

/** To be sent as something new: the last key was used up, or the server may have forgotten it. */
export const renewed = <Each extends Change>(change: Each, key: string): Each => ({
  ...change,
  key,
  triedAt: null,
  refusal: null,
});
