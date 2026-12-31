import { type ReactNode, useId, useState } from 'react';
import { dayOfSeason } from '#domain/season-day.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Button } from '../components/button.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { formatDate, formatNumber, languageTag } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { TitleEntry } from '../server/later-queries.ts';
import { premiereOf, unbrokenDay } from './premiere.ts';
import { isKnown, listOfReasons, reasonName } from './reason-words.ts';
import { ratingOf } from './stub-face.ts';
import * as styles from './title.css.ts';
import { newestFirst, seasonRows } from './title-data.ts';

type SectionProps = { entry: TitleEntry };

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.heading}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

function Score({ rating }: { rating: number }) {
  const { value, outOf, label } = ratingOf(rating);
  return (
    <p className={styles.score}>
      <span aria-hidden="true">
        {value}
        <span className={styles.outOf}>{outOf}</span>
      </span>
      <span className={visuallyHidden}>{label}</span>
    </p>
  );
}

const day = (timestamp: string) => formatDate(timestamp.slice(0, 10), 'day');

const seasonName = (number: number) =>
  number === 0 ? m.season_specials() : m.season_number({ number: formatNumber(number) });

/** The owner's own: the poster to know it by, and what was made of it. */
export function Keepsake({ entry: { title, stub, seasons } }: SectionProps) {
  // Said once a season that the verdict cannot speak of is out.
  const after = stub?.ratedAfterSeason ?? null;
  const isBehind =
    after !== null &&
    seasons.some((each) => each.number > after && dayOfSeason(each) && !each.isDue);
  const hasWords = Boolean(
    stub?.reaction || stub?.reasons.length || stub?.tags.length || stub?.whereWatched || isBehind,
  );
  if (!title.hasImage && !hasWords) return null;
  const colour = stub?.colour ?? stubColourFor(title.id);

  return (
    <div className={styles.keepsake}>
      {title.hasImage && <Poster id={title.id} name={title.name} />}
      {stub && hasWords && (
        <div className={styles.words}>
          {stub.reaction && (
            <figure className={styles.reaction({ colour })}>
              <figcaption className={styles.label}>{m.reaction_heading()}</figcaption>
              <blockquote className={styles.quote}>{stub.reaction}</blockquote>
            </figure>
          )}
          {stub.reasons.some(isKnown) && (
            <ul className={styles.tags} aria-label={m.reasons_label()}>
              {stub.reasons.filter(isKnown).map((code) => (
                <li key={code} className={styles.tag}>
                  {reasonName(code)}
                </li>
              ))}
            </ul>
          )}
          {isBehind && (
            <p className={styles.muted}>{m.after_season({ season: formatNumber(after) })}</p>
          )}
          {stub.tags.length > 0 && (
            <ul className={styles.tags} aria-label={m.tags_label()}>
              {stub.tags.map((tag) => (
                <li key={tag} className={styles.tag}>
                  {tag}
                </li>
              ))}
            </ul>
          )}
          {stub.whereWatched && (
            <p className={styles.muted}>{m.where_watched({ place: stub.whereWatched })}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Its place is the same before it arrives, when it has, and if it never does. */
function Poster({ id, name }: { id: string; name: string }) {
  const [hasFailed, setHasFailed] = useState(false);

  return (
    <div className={styles.poster}>
      {hasFailed ? (
        <p className={styles.noPoster}>{m.poster_failed()}</p>
      ) : (
        <img
          className={styles.image}
          src={`/api/image/${encodeURIComponent(id)}`}
          alt={m.poster_alt({ name })}
          onError={() => setHasFailed(true)}
        />
      )}
    </div>
  );
}

export function Viewings({
  entry: { title, viewings },
  onEdit,
}: SectionProps & { onEdit: (viewingId: string) => void }) {
  return (
    <Section heading={m.viewings_heading()}>
      {viewings.length === 0 ? (
        <p className={styles.muted}>{m.viewings_none()}</p>
      ) : (
        <ul className={styles.rows}>
          {newestFirst(viewings).map((viewing) => (
            <li key={viewing.id} className={styles.row}>
              <div className={styles.viewingWords}>
                <p className={styles.strong}>
                  {viewing.datePrecision === 'unknown' ? (
                    m.date_unknown()
                  ) : (
                    <time
                      // As much of the date as is known.
                      dateTime={viewing.watchedOn?.slice(
                        0,
                        { day: 10, month: 7, year: 4 }[viewing.datePrecision],
                      )}
                    >
                      {formatDate(viewing.watchedOn ?? '', viewing.datePrecision)}
                    </time>
                  )}
                </p>
                {(title.kind === 'series' || !viewing.completed) && (
                  <p className={styles.muted}>
                    {viewing.seasonNumber !== null && (
                      <span>{seasonName(viewing.seasonNumber)}</span>
                    )}
                    {!viewing.completed && <span>{m.viewing_unfinished()}</span>}
                  </p>
                )}
              </div>
              {viewing.rating !== null && <Score rating={viewing.rating} />}
              <div className={styles.correct}>
                <Button kind="quiet" onClick={() => onEdit(viewing.id)}>
                  <span aria-hidden="true">{m.edit_viewing()}</span>
                  <span className={visuallyHidden}>
                    {viewing.datePrecision === 'unknown'
                      ? m.edit_viewing_undated()
                      : m.edit_viewing_of({
                          date: formatDate(viewing.watchedOn ?? '', viewing.datePrecision),
                        })}
                  </span>
                </Button>
              </div>
              {viewing.reasons.length > 0 && (
                <p className={styles.why}>{listOfReasons(viewing.reasons)}</p>
              )}
              {viewing.reaction && <p className={styles.said}>{viewing.reaction}</p>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The owner's date first, as it is the one that decides, and the catalogue's named as such. */
function SeasonDates({
  season,
  localDate,
}: {
  season: TitleEntry['seasons'][number] | null;
  localDate: string | null;
}) {
  if (localDate === null) {
    return season?.premieredOn ? <span>{premiereOf(season.premieredOn, season.isDue)}</span> : null;
  }
  return (
    <>
      <span>{m.season_local({ date: unbrokenDay(localDate) })}</span>
      {season?.premieredOn && (
        <span>{m.season_first_airing({ date: unbrokenDay(season.premieredOn) })}</span>
      )}
    </>
  );
}

export function Seasons({
  entry: { title, stub, seasons, viewings },
  onDate,
}: SectionProps & { onDate: (season: number) => void }) {
  // One that the owner dated stays, with its date, if the catalogue no longer lists it.
  const dates = stub?.localSeasonDates ?? [];
  const dated = dates.map(({ season }) => ({ seasonNumber: season }));
  const rows = title.kind === 'series' ? seasonRows(seasons, viewings, dated) : [];
  if (rows.length === 0) return null;

  return (
    <Section heading={m.seasons_heading()}>
      <ul className={styles.rows}>
        {rows.map(({ number, season, rating, isWatched }) => {
          const localDate = dates.find((each) => each.season === number)?.date ?? null;
          const isFinished = viewings.some(
            (each) => each.seasonNumber === number && each.completed,
          );
          // Twelve seasons would otherwise have twelve. An assistant can date any of them.
          const offersDate = stub && number > 0 && (localDate !== null || !isFinished);
          return (
            <li key={number} className={styles.row}>
              <div className={stub ? styles.viewingWords : styles.rowWords}>
                <p className={styles.strong}>
                  {seasonName(number)}
                  {season?.isNew && <span className={styles.fresh}>{m.season_new()}</span>}
                </p>
                <p className={styles.muted}>
                  {season?.name && season.name !== seasonName(number) && <span>{season.name}</span>}
                  {season?.episodeCount && (
                    <span>{m.season_episodes({ count: season.episodeCount })}</span>
                  )}
                  <SeasonDates season={season} localDate={localDate} />
                </p>
              </div>
              {rating !== null ? (
                <Score rating={rating} />
              ) : (
                isWatched && <p className={styles.muted}>{m.season_watched()}</p>
              )}
              {offersDate && (
                <div className={styles.correct}>
                  <Button kind="plain" onClick={() => onDate(number)}>
                    <span aria-hidden="true">
                      {localDate === null ? m.set_date() : m.change_date()}
                    </span>
                    <span className={visuallyHidden}>
                      {(localDate === null ? m.set_date_of : m.change_date_of)({
                        season: formatNumber(number),
                      })}
                    </span>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

const outcomes = {
  open: m.outcome_open,
  accepted: m.outcome_accepted,
  dismissed: m.outcome_dismissed,
  already_seen: m.outcome_already_seen,
};

export function Suggestions({ entry: { suggestions } }: SectionProps) {
  if (suggestions.length === 0) return null;

  return (
    <Section heading={m.suggestions_heading()}>
      <ul className={styles.rows}>
        {suggestions.toReversed().map((each) => (
          <li key={each.id} className={styles.row}>
            <div className={styles.rowWords}>
              <p className={styles.muted}>{day(each.createdAt)}</p>
              <p>{each.reason}</p>
              <p className={styles.strong}>{outcomes[each.outcome]()}</p>
              {each.outcomeReason && (
                <p className={styles.muted}>
                  {m.suggestion_answer({ reason: each.outcomeReason })}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function About({ entry: { title } }: SectionProps) {
  const { originalName, name, runtimeMinutes, genres, overview } = title;
  const facts = [
    originalName && originalName !== name ? m.original_name({ name: originalName }) : null,
    runtimeMinutes ? m.runtime_minutes({ minutes: formatNumber(runtimeMinutes) }) : null,
    genres.length > 0 ? new Intl.ListFormat(languageTag(), { type: 'unit' }).format(genres) : null,
  ].filter((fact) => fact !== null);
  if (facts.length === 0 && !overview) return null;

  return (
    <Section heading={m.about_heading()}>
      {overview && <p className={styles.prose}>{overview}</p>}
      {facts.map((fact) => (
        <p key={fact} className={styles.muted}>
          {fact}
        </p>
      ))}
    </Section>
  );
}

/** `CC-BY-SA-4.0` as its makers write it. */
const licenceName = (licence: string) => licence.replace(/-(?=\d)/, ' ').replace('CC-', 'CC ');

/** Who the facts came from, as each asks to be credited (docs/data-sources.md). */
export function Sources({ entry: { credits } }: SectionProps) {
  return (
    <Section heading={m.sources_heading()}>
      {credits.length === 0 ? (
        <p className={styles.muted}>{m.sources_manual()}</p>
      ) : (
        <ul className={styles.sources}>
          {credits.map((credit) => (
            <li key={credit.source}>
              <p className={styles.links}>
                <a className={styles.link} href={credit.url} rel="noreferrer">
                  {credit.name}
                </a>
                <a className={styles.link} href={credit.licenceUrl} rel="noreferrer license">
                  {licenceName(credit.licence)}
                </a>
              </p>
              {credit.licence.includes('BY') && (
                <p className={styles.muted}>{m.source_changed()}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
