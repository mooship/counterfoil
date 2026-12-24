/*
 * Asks the real providers, so it is not part of `pnpm check`, and a failure here
 * never blocks a pull request. CONTACT_URL goes in the User-Agent.
 */
import { systemClock } from '#infrastructure/catalogue/system-clock.ts';
import { createTvmazeCatalogue } from '#infrastructure/catalogue/tvmaze.ts';
import { createWikidataCatalogue } from '#infrastructure/catalogue/wikidata.ts';
import { liveProblems } from './catalogue/live-check.ts';

const { CONTACT_URL = '' } = process.env;
if (!URL.canParse(CONTACT_URL)) {
  process.stderr.write('Set CONTACT_URL to how the catalogues can reach you.\n');
  process.exitCode = 1;
} else {
  // Asked without a cache, so that it is the services themselves that answer.
  const options = { fetch, clock: systemClock, contactUrl: CONTACT_URL };
  const problems: string[] = [];
  for (const provider of [createWikidataCatalogue(options), createTvmazeCatalogue(options)]) {
    problems.push(...(await liveProblems(provider, AbortSignal.timeout(60_000))));
  }
  process.stdout.write(problems.length ? `${problems.join('\n')}\n` : 'No problems.\n');
  process.exitCode = problems.length ? 1 : 0;
}
