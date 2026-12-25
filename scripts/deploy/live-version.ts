import type { Cloudflare } from './cloudflare.ts';
import { Stopped } from './stopped.ts';

/** What a version was made from. It travels with the version, as its message. */
export type Origin = { commit: string; settings: string };

const pattern = /^commit ([0-9a-f]{40}) settings ([0-9a-f]{12})$/;

export const messageFor = ({ commit, settings }: Origin) => `commit ${commit} settings ${settings}`;

function originIn(message: string | undefined): Origin | undefined {
  const [, commit, settings] = pattern.exec(message ?? '') ?? [];
  return commit && settings ? { commit, settings } : undefined;
}

/** `number` is that of the version that brought the code. Later versions have higher ones. */
export type LiveVersion = Origin & { versionId: string; number: number };

type Serving = {
  /** Undefined before the first deployment. */
  live: LiveVersion | undefined;
  /** A commit that was live, and that an older one then took the place of. */
  rolledBack: string | undefined;
};

/** What the Worker is serving now, from Cloudflare itself, as a run may have died before it could say. */
export async function readLiveVersion(cloudflare: Cloudflare, worker: string): Promise<Serving> {
  const deployments = await cloudflare.deployments(worker);
  const [current] = deployments;
  if (!current) return { live: undefined, rolledBack: undefined };
  const [serving, ...others] = current.versions;
  if (!serving || others.length > 0) {
    throw new Stopped('Two versions share the traffic. Make one of them live in the dashboard.');
  }

  const versionIds = deployments.flatMap(({ versions }) => versions.map((one) => one.version_id));
  const ours: (Origin & { number: number })[] = [];
  for (const versionId of new Set(versionIds)) {
    const { number, annotations } = await cloudflare.version(worker, versionId);
    const origin = originIn(annotations?.['workers/message']);
    if (origin) ours.push({ ...origin, number });
  }
  // Changing a secret in the dashboard makes a version without a message, from the code before it.
  const [code] = ours;
  if (!code) {
    throw new Stopped(
      'A Worker with this name exists, but nothing says which commit it runs. docs/deploying.md says what to do.',
    );
  }
  const newest = ours.reduce((a, b) => (b.number > a.number ? b : a));
  return {
    live: { ...code, versionId: serving.version_id },
    rolledBack: newest.commit === code.commit ? undefined : newest.commit,
  };
}

/** The version that serves, if this commit and these settings made it. */
export async function readIfLive(
  cloudflare: Cloudflare,
  worker: string,
  origin: Origin,
): Promise<LiveVersion | undefined> {
  const versionId = await servingVersion(cloudflare, worker);
  if (!versionId) return undefined;
  const { number, annotations } = await cloudflare.version(worker, versionId);
  const isOurs = annotations?.['workers/message'] === messageFor(origin);
  return isOurs ? { ...origin, versionId, number } : undefined;
}

export async function servingVersion(
  cloudflare: Cloudflare,
  worker: string,
): Promise<string | undefined> {
  const [current] = await cloudflare.deployments(worker);
  return current?.versions[0]?.version_id;
}
