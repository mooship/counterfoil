/**
 * Takes the pictures of /design in one pinned container, on a developer's computer and in CI
 * alike, and compares them with the committed ones. `--update` takes them anew.
 *
 * Only what Git would commit is sent into the container, so that no secret, local data or
 * node_modules of this computer reaches it, and it can write to `visual/results` alone.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE } from './image.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const results = join(root, 'visual/results');
const snapshots = join(root, 'visual/snapshots');

const options = process.argv.slice(2).filter((option) => option !== '--');
const isUpdate = options.length === 1 && options[0] === '--update';
if (options.length > 0 && !isUpdate) fail('The only option is --update.');

function fail(why: string): never {
  process.stderr.write(`${why}\n`);
  process.exit(1);
}

if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
  fail(
    'The pictures of /design are taken in a container, and Docker does not answer. Start it ' +
      '(OrbStack or Docker Desktop), or leave the comparison to CI. `pnpm check` does not need it.',
  );
}

const listed = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  },
);
// Git ignores these already. Said again, as one committed by mistake must not travel either.
const isSecret = (file: string) => /(^|\/)\.(env|dev\.vars)(?!.*\.example$)/.test(file);
const files = listed
  .split('\0')
  .filter((file) => file && !isSecret(file) && existsSync(join(root, file)));

rmSync(results, { recursive: true, force: true });
mkdirSync(results, { recursive: true });

const tar = spawn('tar', ['--no-xattrs', '-cf', '-', '--null', '-T', '-'], {
  cwd: root,
  env: { ...process.env, COPYFILE_DISABLE: '1' },
  stdio: ['pipe', 'pipe', 'inherit'],
});
tar.stdin.end(files.join('\0'));

/** Of this run alone, so that it is never another's that is removed. */
const name = `counterfoil-visual-${process.pid}-${Date.now()}`;
const removeContainer = () => spawnSync('docker', ['rm', '--force', name], { stdio: 'ignore' });

const container = spawn(
  'docker',
  [
    'run',
    '--rm',
    `--name=${name}`,
    '--init',
    '--interactive',
    // The same machine everywhere. On Apple silicon it is emulated.
    '--platform=linux/amd64',
    '--shm-size=1g',
    `--volume=${results}:/out`,
    // What pnpm has downloaded, kept from one run to the next.
    '--volume=counterfoil-visual-pnpm:/pnpm-store',
    IMAGE,
    'bash',
    '-c',
    'mkdir /work && tar -xf - -C /work && exec bash /work/visual/in-container.sh "$@"',
    'visual',
    ...options,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
// A container that has gone takes no more, which is not worth a failure of its own.
container.stdin.on('error', () => {});
tar.stdout.pipe(container.stdin);

/**
 * Ctrl-C ends the docker command and not the container, which would go on, and could write into
 * the results of a later run.
 */
let stoppedWith: number | undefined;
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  process.on(signal, () => {
    stoppedWith = code;
    // The command first, or it could still be asking for the container after it was removed.
    container.kill('SIGKILL');
    tar.kill();
    removeContainer();
  });
}

container.on('close', (status) => {
  if (stoppedWith) {
    // Again, for one that was only then being made.
    removeContainer();
    process.exitCode = stoppedWith;
  } else if (status !== 0) {
    process.stderr.write(
      'The pictures were not as they are committed, or could not be taken. What differs is in ' +
        'visual/results/report/index.html. If the change is meant, run `pnpm visual --update`.\n',
    );
  } else if (isUpdate) {
    // Only after a whole run, or a failed one would leave some of them behind.
    rmSync(snapshots, { recursive: true, force: true });
    cpSync(join(results, 'snapshots'), snapshots, { recursive: true });
  }
  if (!stoppedWith) process.exitCode = status ?? 1;
});
