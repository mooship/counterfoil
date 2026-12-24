import type { reactCompilerPreset } from '@vitejs/plugin-react';

/** Any component the compiler cannot handle stops the build instead of being skipped. */
export const reactCompilerOptions: NonNullable<Parameters<typeof reactCompilerPreset>[0]> = {
  panicThreshold: 'all_errors',
};
