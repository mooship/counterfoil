import { getTableColumns, sql } from 'drizzle-orm';
import { titleSchema } from '#domain/title.ts';
import { stubs, titles } from './schema.ts';

function parseJson(text: string): unknown {
  return JSON.parse(text);
}

/*
 * What each record is read from. The names in the subqueries are written out,
 * because Drizzle drops a column's table when a query has only one.
 */

export const titleColumns = {
  ...getTableColumns(titles),
  genres: sql`(
    select json_group_array(genres.name) from title_genres
    join genres on genres.id = title_genres.genre_id
    where title_genres.title_id = titles.id
  )`.mapWith(parseJson),
  externalIds: sql`(
    select json_group_array(json_object('provider', provider, 'externalId', external_id))
    from title_external_ids where title_id = titles.id
  )`.mapWith(parseJson),
};

export const stubColumns = {
  ...getTableColumns(stubs),
  tags: sql`(
    select json_group_array(tags.name) from stub_tags
    join tags on tags.id = stub_tags.tag_id
    where stub_tags.stub_id = stubs.id
  )`.mapWith(parseJson),
};

/** Of the latest viewing of the stub that has a reaction, by season, date and then age. */
const latestReaction = (column: 'reaction' | 'season_number') => sql`(
  select ${sql.raw(column)} from viewings
  where viewings.stub_id = stubs.id and viewings.reaction is not null
  order by viewings.season_number desc, viewings.watched_on desc, viewings.id desc limit 1
)`;

/** What was said of a viewing, for a list that has one line for each stub. */
export const viewingReactionColumns = {
  viewingReaction: latestReaction('reaction').mapWith(String).as('viewing_reaction'),
  reactionSeason: latestReaction('season_number').mapWith(Number).as('reaction_season'),
};

/** Enough of a title to know which one is meant. */
export const titleRefSchema = titleSchema
  .pick({ kind: true, name: true, year: true })
  .extend({ titleId: titleSchema.shape.id });

/** A list of any length is one bound value, because D1 allows only 100 to a statement. */
export const valuesOf = (list: readonly unknown[]) =>
  sql`(select value from json_each(${JSON.stringify(list)}))`;
