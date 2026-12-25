import type { ProviderId } from '#domain/catalogue.ts';
import type { Title } from '#domain/title.ts';

/** What a screen needs to credit a catalogue and link to it. */
export type Credit = {
  source: ProviderId;
  name: string;
  licence: string;
  licenceUrl: string;
  url: string;
};

/*
 * The order is the one of precedence: where two catalogues know the same fact, the
 * earlier one is believed (docs/data-sources.md).
 */
const CATALOGUES: Record<
  ProviderId,
  Omit<Credit, 'source' | 'url'> & { home: string; page: (externalId: string) => string }
> = {
  wikidata: {
    name: 'Wikidata',
    licence: 'CC0-1.0',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    home: 'https://www.wikidata.org/',
    page: (id) => `https://www.wikidata.org/wiki/${id}`,
  },
  tvmaze: {
    name: 'TVmaze',
    licence: 'CC-BY-SA-4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    home: 'https://www.tvmaze.com/',
    page: (id) => `https://www.tvmaze.com/shows/${id}`,
  },
};

export const PRECEDENCE = Object.keys(CATALOGUES) as ProviderId[];

/** The catalogues in a title's `source`, which is `manual` or their names joined with `+`. */
export function sourcesOf(source: string): ProviderId[] {
  const named = source.split('+');
  return PRECEDENCE.filter((id) => named.includes(id));
}

/** The `source` and `sourceLicence` of a title with facts from these catalogues. */
export function combinedSource(sources: readonly ProviderId[]) {
  const named = PRECEDENCE.filter((id) => sources.includes(id));
  return {
    source: named.join('+'),
    sourceLicence: named.map((id) => CATALOGUES[id].licence).join(' AND '),
  };
}

/** Every catalogue that a title may have facts from, with its front page. */
export const catalogueCredits: readonly Credit[] = PRECEDENCE.map((source) => {
  const { name, licence, licenceUrl, home } = CATALOGUES[source];
  return { source, name, licence, licenceUrl, url: home };
});

/** One for each catalogue that a title has facts from, and none for one typed by hand. */
export function creditsOf({
  source,
  externalIds,
}: Pick<Title, 'source' | 'externalIds'>): Credit[] {
  return sourcesOf(source).map((id) => {
    const { name, licence, licenceUrl, home, page } = CATALOGUES[id];
    const own = externalIds.find(({ provider }) => provider === id);
    const url = own ? page(encodeURIComponent(own.externalId)) : home;
    return { source: id, name, licence, licenceUrl, url };
  });
}
