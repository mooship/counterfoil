import type { Status } from '#domain/status.ts';
import { formatDate, formatNumber } from '../i18n/locale.ts';
import type { ShownViewing } from '../offline/pending.ts';
import { m } from '../paraglide/messages.js';
import { statuses } from './stub-face.ts';
import * as styles from './versions.css.ts';

/** As much of a viewing, or of the stub, as one side has to say. */
export type Side = Partial<Omit<ShownViewing, 'id'>> & { status?: Status | undefined };

const seasonOf = (number: number) =>
  number === 0 ? m.season_specials() : m.season_number({ number: formatNumber(number) });

const dateOf = (watchedOn: string | null | undefined, precision: ShownViewing['datePrecision']) =>
  precision === 'unknown' ? m.date_unknown() : formatDate(watchedOn ?? '', precision);

/** Which of a title's viewings it is, as the library has it. */
export function whichViewing({ seasonNumber, watchedOn, datePrecision }: ShownViewing): string {
  const date = dateOf(watchedOn, datePrecision);
  return typeof seasonNumber === 'number'
    ? m.conflict_viewing_of_season({ season: seasonOf(seasonNumber), date })
    : date;
}

function linesOf(side: Side): string[] {
  const { status, seasonNumber, watchedOn, datePrecision, rating, reaction, completed } = side;
  return [
    status && statuses[status](),
    typeof seasonNumber === 'number' && seasonOf(seasonNumber),
    datePrecision && dateOf(watchedOn, datePrecision),
    rating !== undefined &&
      (rating === null ? m.no_rating() : m.rating_label({ rating: formatNumber(rating) })),
    reaction !== undefined && (reaction ? m.quoted({ text: reaction }) : m.no_reaction()),
    completed !== undefined && (completed ? m.finished_field() : m.viewing_unfinished()),
  ].filter((line) => typeof line === 'string');
}

/** What was said here beside what the library has now, for the owner to choose between. */
export function Versions({ mine, theirs }: { mine: Side | null; theirs: Side | null }) {
  const sides = [
    { name: m.version_mine(), lines: mine ? linesOf(mine) : [m.version_deleted()] },
    { name: m.version_library(), lines: theirs ? linesOf(theirs) : [m.version_none()] },
  ];
  return (
    <dl className={styles.versions}>
      {sides.map(({ name, lines }) => (
        <div key={name} className={styles.version}>
          <dt className={styles.name}>{name}</dt>
          {lines.map((line) => (
            <dd key={line} className={styles.line}>
              {line}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

/** The fields of a viewing that both sides have something to say about. */
export function sameFields(of: object, viewing: ShownViewing): Side {
  const keys = new Set(Object.keys(of));
  if (keys.has('watchedOn')) keys.add('datePrecision');
  return Object.fromEntries(Object.entries(viewing).filter(([key]) => keys.has(key)));
}
