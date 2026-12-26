import { eq, type Query, type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { NewId } from '#application/ports/new-id.ts';
import { pageSize, toPage } from '#application/ports/page.ts';
import {
  type LinkedSeries,
  MAX_CHANGES_READ,
  type RefreshStep,
  type Seasons,
  type UnaskedSeries,
} from '#application/ports/seasons.ts';
import { aYearBefore, seasonSchema } from '#domain/season.ts';
import { SEEN_STATUSES } from '#domain/status.ts';
import { stubColourSchema } from '#domain/stub-colour.ts';
import { titleSchema } from '#domain/title.ts';
import { titleColumns } from './columns.ts';
import { saveJob } from './job-store.ts';
import { withSafeErrors } from './safe-errors.ts';
import { seasons, stubs, titles } from './schema.ts';

const dayOf = (milliseconds: SQL) => sql`date(${milliseconds} / 1000, 'unixepoch')`;

/**
 * The day after which a season is new, for one viewing of the season before: the last day that
 * it can have been. Without any date it says nothing, and what came lately counts too.
 */
const newAfter = (today: string) => sql`case date_precision
  when 'day' then watched_on
  when 'month' then min(date(watched_on, 'start of month', '+1 month', '-1 day'), ${dayOf(sql`viewings.created_at`)})
  when 'year' then min(substr(watched_on, 1, 4) || '-12-31', ${dayOf(sql`viewings.created_at`)})
  else min(${aYearBefore(today)}, ${dayOf(sql`viewings.created_at`)})
end`;

/** The day a season counts from, and null if it is not known to be newer than the series. */
const newFrom = sql`coalesce(seasons.premiered_on,
  case when seasons.created_at > season_refreshes.created_at
    then ${dayOf(sql`seasons.created_at`)} end)`;

const isSeen = (status: SQL) => sql`${status} in ${SEEN_STATUSES}`;

/**
 * The day a stub was first recorded as seen. The changes of one stub are read by an index, in
 * the order they were made, and only up to the one that is looked for.
 */
const recordedAsSeen = sql`(
  select ${dayOf(sql`changes.created_at`)} from changes
  where changes.entity_id = stubs.id and changes.entity = 'stub' and changes.undone_at is null
    and ${isSeen(sql`changes.after ->> 'status'`)}
  order by changes.id limit 1
)`;

/**
 * The one rule of which seasons are new to the owner, for each series that `viewings`
 * and `series` leave in. Each series is looked at once for its highest season and the
 * first day of that. SQLite takes `first_day` from the row that has the greatest season
 * number, as it documents.
 *
 * A series that was seen, but with no viewing that says of which season, counts from the day
 * that was recorded, with 0 as its highest season.
 */
const newSeasons = (today: string, only: (stubId: SQL) => SQL, series: SQL) => sql`
  with by_viewing as materialized (
    select stub_id, max(season_number) as highest, first_day
    from (
      select stub_id, season_number, min(${newAfter(today)}) as first_day
      from viewings where season_number is not null and ${only(sql`stub_id`)}
      group by stub_id, season_number
    )
    group by stub_id
  )
  select seasons.id as season_id, ${newFrom} as new_from
  from (
    select stub_id, highest, first_day from by_viewing where highest > 0
    union all
    select stubs.id, 0, ${recordedAsSeen}
    from stubs
    cross join season_refreshes on season_refreshes.title_id = stubs.title_id
    where ${isSeen(sql`stubs.status`)} and ${only(sql`stubs.id`)}
      and stubs.id not in (select stub_id from by_viewing)
  ) as watched
  cross join stubs on stubs.id = watched.stub_id
  cross join season_refreshes on season_refreshes.title_id = stubs.title_id
  cross join title_external_ids as link on link.provider = season_refreshes.provider
    and link.external_id = season_refreshes.external_id and link.title_id = stubs.title_id
  cross join seasons on seasons.title_id = stubs.title_id
    and seasons.number > watched.highest
  where new_from > watched.first_day and ${series}`;

/**
 * Statements that act only if the job was saved just before them in the same batch, and
 * only for series that still have the link that was asked about.
 */
function saveSeries({ provider, refreshed, job, now }: RefreshStep, newId: NewId): SQL[] {
  if (refreshed.length === 0) return [];
  const at = now.getTime();
  const series = JSON.stringify(
    refreshed.map(({ titleId, externalId, endYear }) => ({ titleId, externalId, endYear })),
  );
  const found = JSON.stringify(
    refreshed.flatMap(({ titleId, externalId, seasons: own }) =>
      own.map((season) => ({ ...season, titleId, externalId, id: newId() })),
    ),
  );
  const counts = sql`exists (
      select 1 from scheduled_jobs where name = ${job.name} and step_id = ${job.stepId}
    ) and exists (
      select 1 from title_external_ids as link
      where link.provider = ${provider} and link.external_id = item.value ->> 'externalId'
        and link.title_id = item.value ->> 'titleId'
    )`;
  /** Of series whose seasons came from another record, which was the wrong one. */
  const relinked = sql`(
    select title_id from json_each(${series}) as item
    join season_refreshes on title_id = item.value ->> 'titleId'
    where (season_refreshes.provider, season_refreshes.external_id)
      is not (${provider}, item.value ->> 'externalId') and ${counts}
  )`;
  return [
    sql`delete from seasons where title_id in ${relinked}`,
    sql`delete from season_refreshes where title_id in ${relinked}`,
    sql`insert into season_refreshes
        (title_id, provider, external_id, end_year, created_at, updated_at)
      select item.value ->> 'titleId', ${provider}, item.value ->> 'externalId',
        item.value ->> 'endYear', ${at}, ${at}
      from json_each(${series}) as item where ${counts}
      on conflict (title_id) do update
      set end_year = excluded.end_year, updated_at = excluded.updated_at`,
    sql`insert into seasons
        (id, title_id, number, name, episode_count, premiered_on, created_at, updated_at)
      select item.value ->> 'id', item.value ->> 'titleId', item.value ->> 'number',
        item.value ->> 'name', item.value ->> 'episodeCount', item.value ->> 'premieredOn',
        ${at}, ${at}
      from json_each(${found}) as item where ${counts}
      on conflict (title_id, number) do update
      set name = coalesce(excluded.name, name),
        episode_count = coalesce(excluded.episode_count, episode_count),
        premiered_on = coalesce(excluded.premiered_on, premiered_on),
        updated_at = excluded.updated_at
      where (coalesce(excluded.name, name), coalesce(excluded.episode_count, episode_count),
        coalesce(excluded.premiered_on, premiered_on)) is not (name, episode_count, premiered_on)`,
  ];
}

/**
 * What to ask the provider about each title: the first of its links there, and
 * `season_refreshes` if that link was asked about before. For a query that reads `titles`.
 */
const linkAt = (provider: string) => sql`
  cross join title_external_ids as link on link.provider = ${provider}
    and link.external_id = (
      -- With the plus sign it looks through the IDs of the title, and not of the provider.
      select min(external_id) from title_external_ids
      where title_id = titles.id and +provider = ${provider}
    )
  left join season_refreshes on season_refreshes.title_id = titles.id
    and season_refreshes.provider = link.provider
    and season_refreshes.external_id = link.external_id`;

const isFollowed = sql`titles.kind = 'series' and exists (
  select 1 from stubs where stubs.title_id = titles.id and stubs.status <> 'dropped'
)`;

export function createD1SeasonStore(d1: D1Database, newId: NewId): Seasons {
  const db = drizzle(d1);
  // Drizzle's own batch cannot bind the values of a statement written as SQL.
  const dialect = new SQLiteSyncDialect();
  const prepare = ({ sql: text, params }: Query) => d1.prepare(text).bind(...params);
  return withSafeErrors<Seasons>({
    listOngoing({ provider, after, year, askedBefore, limit }) {
      return db.all<LinkedSeries>(sql`
        select titles.id as titleId, link.external_id as externalId
        from titles ${linkAt(provider)}
        where titles.id > ${after ?? ''} and ${isFollowed}
          and (season_refreshes.title_id is null or (
            coalesce(titles.end_year > ${year}, 1)
            and (coalesce(season_refreshes.end_year > ${year}, 1)
              or season_refreshes.updated_at <= ${askedBefore.getTime()})
          ))
        order by titles.id limit ${limit}`);
    },

    async listUnasked({ provider, after, limit }) {
      const recent = sql`recent as (
        select id, entity, entity_id from changes
        where id > ${after ?? ''} order by id limit ${MAX_CHANGES_READ}
      )`;
      const rows = await db.all<UnaskedSeries | { changeId: string | null; titleId: null }>(sql`
        with ${recent}
        select null as titleId, null as externalId, max(id) as changeId from recent
        union all
        select * from (
          select titles.id, link.external_id, touched.change_id
          from (
            select title_id, max(change_id) as change_id from (
              select entity_id as title_id, id as change_id from recent where entity = 'title'
              union all
              select stubs.title_id, recent.id from recent
              cross join stubs on stubs.id = recent.entity_id
              where recent.entity = 'stub'
            )
            group by title_id
          ) as touched
          cross join titles on titles.id = touched.title_id
          ${linkAt(provider)}
          where ${isFollowed} and season_refreshes.title_id is null
          order by touched.change_id limit ${limit}
        )`);
      return {
        series: rows.flatMap((row) => (row.titleId === null ? [] : [row])),
        through: rows.find(({ titleId }) => titleId === null)?.changeId ?? null,
      };
    },

    async saveStep(step) {
      const [saved] = await d1.batch([
        prepare(saveJob(db, step.job, step.seen, step.now).toSQL()),
        ...saveSeries(step, newId).map((statement) => prepare(dialect.sqlToQuery(statement))),
      ]);
      return saved?.results.length === 1;
    },

    async listNew({ includeDropped, today }, page) {
      const { after } = page;
      const size = pageSize(page);
      const listed = sql`${includeDropped ? sql`true` : sql`stubs.status <> 'dropped'`}
        ${after ? sql`and (new_from, seasons.id) < (${after.sortedBy}, ${after.id})` : sql``}`;
      const newest = sql`(
        ${newSeasons(today, () => sql`true`, listed)}
        order by new_from desc, seasons.id desc limit ${size + 1}
      ) as newest`;
      const rows = await db
        .select({
          title: titleColumns,
          colour: stubs.colour,
          season: {
            id: seasons.id,
            number: seasons.number,
            name: seasons.name,
            episodeCount: seasons.episodeCount,
            premieredOn: seasons.premieredOn,
          },
          newFrom: sql<string>`newest.new_from`,
        })
        .from(newest)
        .crossJoin(seasons)
        .crossJoin(titles)
        .crossJoin(stubs)
        .where(
          sql`${eq(seasons.id, sql`newest.season_id`)} and ${eq(titles.id, seasons.titleId)}
            and ${eq(stubs.titleId, titles.id)}`,
        )
        .orderBy(sql`newest.new_from desc, newest.season_id desc`);
      const { items, next } = toPage(rows, size, ({ season, newFrom: sortedBy }) => ({
        sortedBy,
        id: season.id,
      }));
      return {
        items: items.map(({ title, colour, season }) => ({
          title: titleSchema.parse(title),
          colour: stubColourSchema.nullable().parse(colour),
          season: seasonSchema.parse(season),
        })),
        next,
      };
    },

    async findSeasons(titleId, today) {
      const own = (stubId: SQL) =>
        sql`${stubId} in (select id from stubs where title_id = ${titleId})`;
      const rows = await db.all<{ isNew: number } & Record<string, unknown>>(sql`
        select number, name, episode_count as episodeCount, premiered_on as premieredOn,
          id in (select season_id from (${newSeasons(today, own, sql`true`)})) as isNew
        from seasons where title_id = ${titleId}
        order by number`);
      return rows.map((row) => ({ ...seasonSchema.parse(row), isNew: row.isNew === 1 }));
    },
  });
}
