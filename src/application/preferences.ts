import type { Preferences } from '#domain/preferences.ts';
import type { PreferenceStore } from './ports/preferences.ts';

export type TimeZonePorts = {
  preferences: PreferenceStore;
  /** What the instance was set up with, which holds until the owner chooses another in the app. */
  configuredTimeZone: string;
};

/** The owner's time zone, which says what day it is. */
export async function readTimeZone({
  preferences,
  configuredTimeZone,
}: TimeZonePorts): Promise<string> {
  return (await preferences.read())?.timeZone ?? configuredTimeZone;
}

/** Only what is logged from now on goes by it: the day of a viewing is kept as it was said. */
export async function savePreferences(
  { preferences, now }: Pick<TimeZonePorts, 'preferences'> & { now: () => Date },
  chosen: Preferences,
): Promise<void> {
  await preferences.save(chosen, now());
}
