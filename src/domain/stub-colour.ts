import { z } from 'zod';

const colours = [1, 2, 3, 4, 5, 6] as const;

// Marked as free of effects, so that a screen which only picks a colour does not carry Zod.
export const stubColourSchema = /* @__PURE__ */ z.literal(colours);
export type StubColour = z.infer<typeof stubColourSchema>;

/** Gives a title the same colour on every visit. The colour carries no meaning. */
export function stubColourFor(titleId: string): StubColour {
  let hash = 0x811c9dc5;
  for (let index = 0; index < titleId.length; index += 1) {
    hash = Math.imul(hash ^ titleId.charCodeAt(index), 0x01000193);
  }
  return colours[(hash >>> 0) % colours.length] ?? 1;
}
