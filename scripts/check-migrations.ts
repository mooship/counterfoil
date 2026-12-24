import { checkMigrations } from './migrations/check.ts';
import { fetchMain } from './migrations/history.ts';

try {
  const main = fetchMain('.');
  const { problems, destructive } = await checkMigrations('.', main);
  for (const { file, kind, statement } of destructive) {
    process.stdout.write(`Destructive SQL in ${file} (${kind}):\n${statement}\n\n`);
  }
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length > 0) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
