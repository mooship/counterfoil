// Apart from the schemas, so that the client can follow the rule without loading Zod, which
// tries `eval` as it makes a schema, and the content policy of the app refuses that.

export type Dated = { premieredOn: string | null; localDate?: string | null };

/**
 * The one rule of which day a season goes by: the owner's, where they gave one, and otherwise
 * the catalogue's. The list of stubs and that of new seasons follow it in SQL.
 */
export const dayOfSeason = ({ premieredOn, localDate }: Dated): string | null =>
  localDate ?? premieredOn;
