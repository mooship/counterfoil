import type { Preferences } from '#domain/preferences.ts';

export type PreferenceStore = {
  /** Null if the owner has chosen nothing in the app. */
  read(): Promise<Preferences | null>;
  save(preferences: Preferences, now: Date): Promise<void>;
};
