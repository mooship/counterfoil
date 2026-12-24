import type { CatalogueProvider } from '#application/ports/catalogue-provider.ts';
import type { TitleKind } from '#domain/title.ts';

/** Long-standing titles, so that only a change at the provider can lose one. */
const questions: { text: string; kind: TitleKind }[] = [
  { text: 'Metropolis', kind: 'film' },
  { text: 'Twin Peaks', kind: 'series' },
];

/**
 * Whether a live provider still answers in the shape expected of it. It gives what
 * is wrong, if anything, and nothing of what the provider holds.
 */
export async function liveProblems(
  provider: CatalogueProvider,
  signal: AbortSignal,
): Promise<string[]> {
  const problems: string[] = [];
  for (const { text, kind } of questions) {
    const note = (problem: string) => problems.push(`${provider.id}, a ${kind}: ${problem}`);
    try {
      const found = await provider.search({ text, kind }, signal);
      const first = found.find((each) => each.year !== null && each.originalLanguage !== null);
      if (!first) {
        note('search found nothing with a year and a language');
        continue;
      }
      if (!first.genres.length) note('no genres');
      if (!first.externalIds.some((id) => id.provider === 'imdb')) note('no IMDb ID');
      const title = await provider.getTitle(first.externalId, signal);
      if (title?.name !== first.name) note('the title found could not be looked up');
    } catch (error) {
      note(error instanceof Error ? error.message : 'failed');
    }
  }
  return problems;
}
