/*
 * What the sign-in page is to say once, of what led to it. Held in memory alone, so that nothing
 * is left on the device.
 */
export type Parting = 'deleted' | 'maybe_deleted' | 'cleared';

let kept: Parting | undefined;

export function keepParting(parting: Parting): void {
  kept = parting;
}

export const readParting = (): Parting | undefined => kept;

export function forgetParting(): void {
  kept = undefined;
}
