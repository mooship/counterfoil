import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

/** Notes what it is asked. Its container goes on until it is stopped, as a real one would. */
const DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$LOG"
if [[ $1 == run ]]; then
  cat > /dev/null
  echo running
  exec sleep 60
fi
`;

test.for(['SIGINT', 'SIGTERM'] as const)(
  'on %s, the container of this run is removed, and no other',
  async (signal) => {
    // A repository of its own, so that no results of this one are touched.
    const root = mkdtempSync(join(tmpdir(), 'counterfoil-visual-'));
    try {
      cpSync('visual/run.ts', join(root, 'visual/run.ts'));
      cpSync('visual/image.ts', join(root, 'visual/image.ts'));
      mkdirSync(join(root, 'bin'));
      writeFileSync(join(root, 'bin/docker'), DOCKER);
      chmodSync(join(root, 'bin/docker'), 0o755);
      // Without Git's own variables. In the push hook they name this repository, and "init" would
      // then change the settings of this one.
      execFileSync('git', ['init', '--quiet'], { cwd: root, env: { PATH: process.env['PATH'] } });

      const log = join(root, 'asked');
      const run = spawn(process.execPath, [join(root, 'visual/run.ts')], {
        env: { PATH: `${join(root, 'bin')}:${process.env['PATH']}`, LOG: log },
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      await new Promise((resolve) => run.stdout.once('data', resolve));
      const ended = new Promise((resolve) => run.once('exit', (code) => resolve(code)));
      run.kill(signal);

      expect(await ended).toBe(signal === 'SIGINT' ? 130 : 143);
      const asked = readFileSync(log, 'utf8').split('\n');
      const name = /--name=(counterfoil-visual-\S+)/.exec(asked.join(' '))?.[1];
      expect(asked).toContain(`rm --force ${name}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
