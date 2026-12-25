import type { Preferences } from '#domain/preferences.ts';
import type { PreferenceStore } from '../ports/preferences.ts';

export function createInMemoryPreferences(): PreferenceStore {
  let chosen: Preferences | null = null;
  return {
    read: async () => chosen,
    save: async (preferences) => {
      chosen = preferences;
    },
  };
}
