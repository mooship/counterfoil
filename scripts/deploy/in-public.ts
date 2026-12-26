import type { Outcome, World } from './job.ts';
import { createRedactor } from './redact.ts';
import { privateValues } from './settings.ts';
import { Stopped } from './stopped.ts';

type Voice = {
  say: (line: string) => void;
  /** The end of what a program said, fit to be printed. */
  quote: (output: string) => string;
};

export const reasonFor = (error: unknown) =>
  `Stopped. ${error instanceof Error ? error.message : 'Something threw no error.'}`;

/** Does this work unless the owner has paused it, and says why if it stops. Every word is public. */
export async function workInPublic(
  { environment, print }: Pick<World, 'environment' | 'print'>,
  work: (voice: Voice) => Promise<Outcome>,
): Promise<Outcome> {
  const redact = createRedactor([...privateValues(environment), environment['GITHUB_TOKEN'] ?? '']);
  const say = (line: string) => print(redact(line));
  // Cut only once it is redacted, or the end of a value would be left over.
  const quote = (output: string) => redact(output).slice(-3_000);
  try {
    // Whatever else somebody wrote there, they did not mean that work goes on.
    if (!['', 'false'].includes(environment['AGENT_PAUSED']?.trim() ?? '')) {
      throw new Stopped('AGENT_PAUSED is set. Run this again once the owner has resumed work.');
    }
    return await work({ say, quote });
  } catch (error) {
    say(reasonFor(error));
    return { ok: false };
  }
}
