/** Lowering a floor needs the owner (SPEC.md 13.3 and 18.4). */
export const coverageFloors = {
  lines: 85,
  branches: 85,
  'src/domain/**': { lines: 95, branches: 95 },
  'src/application/**': { lines: 95, branches: 95 },
};
