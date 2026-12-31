import type { MigrationFiles } from '../migrations/history.ts';
import type { Cf } from './cf.ts';
import type { Cloudflare, Storage } from './cloudflare.ts';
import type { Run } from './commands.ts';
import type { Issue } from './issue.ts';
import { limits } from './limits.ts';
import type { Repository } from './repository.ts';
import type { Settings } from './settings.ts';
import { Stopped } from './stopped.ts';

export type World = {
  /** Holds the owner's values, and whatever else the workflow gives. */
  environment: Record<string, string | undefined>;
  /** For programs that must see no secret. */
  plainEnvironment: Record<string, string>;
  repository: Repository;
  fetch: typeof fetch;
  run: Run;
  wait: (milliseconds: number) => Promise<void>;
  now: () => Date;
  /** Whether anything answers to this name on the internet. */
  resolves: (hostname: string) => Promise<boolean>;
  print: (line: string) => void;
};

export type Outcome = {
  ok: boolean;
  issue?: Issue;
  /** A weekly backup was made, and copies that a deletion made due may still be there. */
  copiesKept?: true;
  /** The same, for old weekly backups that could not be removed. */
  oldKept?: true;
};

export type Job = {
  world: World;
  settings: Settings;
  say: (line: string) => void;
  /** The end of what a program said, fit to be printed. */
  quote: (output: string) => string;
  startedAt: number;
  worker: string;
  commit: string;
  cloudflare: Cloudflare;
  cf: Cf;
  migrations: MigrationFiles;
  /** The owner's own, which the app cannot reach. */
  storage: Storage;
};

/** Nothing starts to change that could not also be finished, or undone, before GitHub ends the job. */
export function requireTime({ world, startedAt }: Job): void {
  if (world.now().getTime() - startedAt > limits.beforeChanging * 60_000) {
    throw new Stopped('There is too little time left to finish or to go back. Run this again.');
  }
}
