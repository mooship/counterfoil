import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { pageSize, toPage } from '#application/ports/page.ts';
import type { Listed, Taste } from '#application/ports/taste.ts';
import { actorSchema } from '#domain/change.ts';
import { reasonsSchema } from '#domain/reasons.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import {
  MAX_DISLIKED_RATING,
  MIN_LIKED_RATING,
  PROFILE_TEXT_LIMIT,
} from '#domain/taste-profile.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { titleSchema } from '#domain/title.ts';
import { viewingSchema } from '#domain/viewing.ts';
import { titleColumns, titleRefSchema, valuesOf } from './columns.ts';
import { withSafeErrors } from './safe-errors.ts';
import { stubs, suggestions, tasteRules, titles, viewings } from './schema.ts';

/**
 * No more of a title than says which one it is, as its texts can be long. A batch returns
 * rows by column name, so the ID needs one that no table joined to it has.
 */
const titleRef = {
  titleId: sql<string>`${titles.id}`.as('ref_id'),
  kind: titles.kind,
  name: titles.name,
  year: titles.year,
};

/*
 * The names in these subqueries are written out, because Drizzle drops a column's table
 * when a query has only one.
 */

/** As much of a long text as says that it is long. The rest is never read. */
const start = (column: AnySQLiteColumn) =>
  sql<string | null>`substr(${column}, 1, ${sql.raw(String(PROFILE_TEXT_LIMIT + 1))})`;

/** Of the latest viewing of the stub that has the fact, by season, date and then age. */
const latestWith = (has: string) => (column: string) =>
  sql`(
  select ${sql.raw(column)} from viewings
  where viewings.stub_id = stubs.id and viewings.${sql.raw(has)}
  order by viewings.season_number desc, viewings.watched_on desc, viewings.id desc limit 1
)`;
const latestReaction = latestWith('reaction is not null');
const latestRating = latestWith('rating is not null');
const latestReasons = latestWith(`reasons <> '[]'`);

/** Of the newest change to a taste rule. Change IDs sort by time. */
const lastChangeOfRule = (column: 'actor' | 'client_name') => sql`(
  select ${sql.raw(column)} from changes
  where changes.entity_id = taste_rules.id order by changes.id desc limit 1
)`;

/** Only the last answer of a title says whether it is turned down. */
const isLastAnswer = sql`not exists (
  select 1 from suggestions as newer
  where newer.title_id = suggestions.title_id and newer.outcome <> 'open'
  and (newer.updated_at, newer.id) > (suggestions.updated_at, suggestions.id)
)`;

const shownRuleSchema = tasteRuleSchema.pick({ id: true, kind: true, text: true });
/** Its texts may be the start of one, which the schema of a whole text would accept too. */
const answerSchema = suggestionSchema.pick({
  id: true,
  updatedAt: true,
  reason: true,
  outcomeReason: true,
});

function listed<Row, Item>(
  [counted]: readonly { total: number }[],
  rows: readonly Row[],
  read: (row: Row) => Item,
): Listed<Item> {
  return { total: counted?.total ?? 0, items: rows.map(read) };
}

export function createD1Taste(d1: D1Database): Taste {
  const db = drizzle(d1);
  const total = { total: count() };
  /*
   * Each count reads the same index as its list and no rows. A cross join keeps SQLite
   * to the order of the table that is sorted by, so that it stops at the limit.
   */
  const profiled = {
    title: titleRef,
    status: stubs.status,
    rating: stubs.rating,
    ratedAfterSeason: stubs.ratedAfterSeason,
    reaction: start(stubs.reaction).as('reaction_start'),
    reasons: stubs.reasons,
    viewingRating: latestRating('rating').mapWith(Number).as('viewing_rating'),
    ratedSeason: latestRating('season_number').mapWith(Number).as('rated_season'),
  };
  const stubsWhere = (where: SQL, order: SQL[], limit: number) =>
    db
      .select(profiled)
      .from(stubs)
      .crossJoin(titles)
      .where(and(eq(titles.id, stubs.titleId), where))
      .orderBy(...order, desc(stubs.id))
      .limit(limit);
  const countStubs = (where: SQL) => db.select(total).from(stubs).where(where);
  const readStub = <Row extends { title: unknown }>(row: Row) => ({
    ...row,
    title: titleRefSchema.parse(row.title),
  });

  return withSafeErrors({
    async readProfile(limits) {
      const liked = gte(stubs.rating, MIN_LIKED_RATING);
      const disliked = lte(stubs.rating, MAX_DISLIKED_RATING);
      const dropped = eq(stubs.status, 'dropped');
      const dated = isNotNull(viewings.watchedOn);
      const active = eq(tasteRules.active, true);
      const dismissed = sql`${eq(suggestions.outcome, 'dismissed')} and ${isLastAnswer}`;
      const found = await db.batch([
        countStubs(liked),
        stubsWhere(liked, [desc(stubs.rating)], limits.liked),
        countStubs(disliked),
        stubsWhere(disliked, [asc(stubs.rating)], limits.disliked),
        countStubs(dropped),
        db
          .select({
            ...profiled,
            viewingReaction: latestReaction(`substr(reaction, 1, ${PROFILE_TEXT_LIMIT + 1})`)
              .mapWith(String)
              .as('viewing_reaction'),
            reactionSeason: latestReaction('season_number').mapWith(Number).as('reaction_season'),
            viewingReasons: latestReasons('reasons').mapWith(String).as('viewing_reasons'),
            reasonsSeason: latestReasons('season_number').mapWith(Number).as('reasons_season'),
            reasonsRating: latestReasons('rating').mapWith(Number).as('reasons_rating'),
          })
          .from(stubs)
          .crossJoin(titles)
          .where(and(eq(titles.id, stubs.titleId), dropped))
          .orderBy(desc(stubs.updatedAt), desc(stubs.id))
          .limit(limits.dropped),
        db.select(total).from(viewings).where(dated),
        db
          .select({
            title: titleRef,
            titleRating: sql<number | null>`${stubs.rating}`.as('title_rating'),
            ratedAfterSeason: sql<number | null>`${stubs.ratedAfterSeason}`.as('title_rated_after'),
            viewing: {
              seasonNumber: viewings.seasonNumber,
              watchedOn: viewings.watchedOn,
              datePrecision: viewings.datePrecision,
              completed: viewings.completed,
              rating: viewings.rating,
              reaction: start(viewings.reaction).as('viewing_start'),
              reasons: viewings.reasons,
            },
          })
          .from(viewings)
          .crossJoin(stubs)
          .crossJoin(titles)
          .where(and(eq(stubs.id, viewings.stubId), eq(titles.id, stubs.titleId), dated))
          .orderBy(desc(viewings.watchedOn), desc(viewings.id))
          .limit(limits.recentViewings),
        db.select(total).from(tasteRules).where(active),
        db
          .select({
            id: tasteRules.id,
            kind: tasteRules.kind,
            text: tasteRules.text,
            lastActor: lastChangeOfRule('actor').mapWith(String).as('last_actor'),
            lastClientName: lastChangeOfRule('client_name').mapWith(String).as('last_client_name'),
          })
          .from(tasteRules)
          .where(active)
          .orderBy(desc(tasteRules.createdAt), desc(tasteRules.id))
          .limit(limits.rules),
        db.select(total).from(suggestions).where(dismissed),
        db
          .select({
            title: titleRef,
            suggestion: {
              id: sql<string>`${suggestions.id}`.as('answered_id'),
              updatedAt: suggestions.updatedAt,
              reason: start(suggestions.reason).as('reason_start'),
              outcomeReason: start(suggestions.outcomeReason).as('answer_start'),
            },
          })
          .from(suggestions)
          .crossJoin(titles)
          .where(and(eq(titles.id, suggestions.titleId), dismissed))
          .orderBy(desc(suggestions.updatedAt), desc(suggestions.id))
          .limit(limits.dismissals),
      ]);
      return {
        liked: listed(found[0], found[1], readStub),
        disliked: listed(found[2], found[3], readStub),
        dropped: listed(found[4], found[5], ({ viewingReasons, ...row }) => ({
          ...readStub(row),
          // Null where no viewing has any.
          viewingReasons: reasonsSchema.parse(JSON.parse(viewingReasons ?? '[]')),
        })),
        recentViewings: listed(found[6], found[7], ({ title, viewing, ...ofStub }) => ({
          ...ofStub,
          title: titleRefSchema.parse(title),
          viewing: viewingSchema.parse(viewing),
        })),
        rules: listed(found[8], found[9], ({ lastActor, lastClientName, ...row }) => ({
          rule: shownRuleSchema.parse(row),
          lastWrittenBy: { actor: actorSchema.parse(lastActor), clientName: lastClientName },
        })),
        dismissals: listed(found[10], found[11], ({ title, suggestion }) => ({
          title: titleRefSchema.parse(title),
          suggestion: answerSchema.parse(suggestion),
        })),
      };
    },

    async findSuggestions(ids) {
      const rows = await db
        .select()
        .from(suggestions)
        .where(inArray(suggestions.id, valuesOf(ids)));
      const found = new Map(rows.map((row) => [row.id, suggestionSchema.parse(row)]));
      return ids.map((id) => found.get(id) ?? null);
    },

    async listSuggestions(outcome, page) {
      const { after } = page;
      const size = pageSize(page);
      const rows = await db
        .select({ title: titleColumns, suggestion: suggestions })
        .from(suggestions)
        .crossJoin(titles)
        .where(
          and(
            eq(titles.id, suggestions.titleId),
            eq(suggestions.outcome, outcome),
            after &&
              sql`(${suggestions.updatedAt}, ${suggestions.id}) < (${after.sortedBy}, ${after.id})`,
          ),
        )
        .orderBy(desc(suggestions.updatedAt), desc(suggestions.id))
        .limit(size + 1);
      const items = rows.map(({ title, suggestion }) => ({
        title: titleSchema.parse(title),
        suggestion: suggestionSchema.parse(suggestion),
      }));
      return toPage(items, size, ({ suggestion }) => ({
        sortedBy: suggestion.updatedAt.getTime(),
        id: suggestion.id,
      }));
    },

    async findTasteRule(id) {
      const row = await db.select().from(tasteRules).where(eq(tasteRules.id, id)).get();
      return row ? tasteRuleSchema.parse(row) : null;
    },

    async listTasteRules({ active }, page) {
      const { after } = page;
      const size = pageSize(page);
      const rows = await db
        .select()
        .from(tasteRules)
        .where(
          and(
            eq(tasteRules.active, active),
            after &&
              sql`(${tasteRules.createdAt}, ${tasteRules.id}) < (${after.sortedBy}, ${after.id})`,
          ),
        )
        .orderBy(desc(tasteRules.createdAt), desc(tasteRules.id))
        .limit(size + 1);
      const rules = rows.map((row) => tasteRuleSchema.parse(row));
      return toPage(rules, size, ({ createdAt, id }) => ({ sortedBy: createdAt.getTime(), id }));
    },
  });
}
