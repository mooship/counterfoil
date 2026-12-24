/** Changing anything in this file needs the owner (SPEC.md 13.3 and 18.4). */
export const coverageFloors = {
  lines: 85,
  branches: 85,
  'src/domain/**': { lines: 95, branches: 95 },
  'src/application/**': { lines: 95, branches: 95 },
};

/** Entry points, which only wire things together, and test files. */
export const coverageExclusions = [
  'src/client/main.tsx',
  'scripts/commit-msg-hook.ts',
  'scripts/pull-request-title.ts',
  '.claude/hooks/check-command.ts',
  '**/*.test.{ts,tsx}',
  '**/test-setup.ts',
];
