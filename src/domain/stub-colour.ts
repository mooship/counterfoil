import { z } from 'zod';

const COLOURS = 6;

/** The owner's choice for one stub, or null to use the colour derived from its title. */
export const stubColourSchema = z.int().min(1).max(COLOURS);
export type StubColour = 1 | 2 | 3 | 4 | 5 | 6;

/** Gives a title the same colour on every visit. The colour carries no meaning. */
export function stubColourFor(titleId: string): StubColour {
  let hash = 0x811c9dc5;
  for (let index = 0; index < titleId.length; index += 1) {
    hash = Math.imul(hash ^ titleId.charCodeAt(index), 0x01000193);
  }
  return (((hash >>> 0) % COLOURS) + 1) as StubColour;
}
