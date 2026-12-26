import { Link } from '@tanstack/react-router';
import { stubColourFor } from '#domain/stub-colour.ts';
import { BlankStub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import { formatNumber } from '../i18n/locale.ts';
import { useQueue } from '../offline/queue.ts';
import { m } from '../paraglide/messages.js';
import { itemsOf } from '../server/queries.ts';
import type { NewSeason } from '../server/up-next-queries.ts';
import { useTitleLink } from './listed-ticket.tsx';
import { premiereOf } from './premiere.ts';
import * as stubs from './stubs.css.ts';
import * as styles from './up-next.css.ts';
import { type List, Part } from './up-next-part.tsx';

function Arrival({ item }: { item: NewSeason }) {
  const { title, colour, season, isDue } = item;
  const { isOpen: _, ...linkTo } = useTitleLink(title.id);

  return (
    <StubRow
      name={title.name}
      // The date is the longer, and has the wider column of a row on a wide screen.
      details={
        season.premieredOn === null ? m.season_undated() : premiereOf(season.premieredOn, isDue)
      }
      status={m.season_number({ number: formatNumber(season.number) })}
      colour={colour ?? stubColourFor(title.id)}
      headingLevel={3}
      link={(cover) => <Link {...linkTo} {...cover} />}
    />
  );
}

export function NewSeasons({ list }: { list: List<NewSeason> }) {
  const keyOf = ({ title, season }: NewSeason) => `${title.id} ${season.number}`;
  const logged = new Set(
    useQueue().flatMap(({ kind, about, body }) =>
      kind === 'log' ? body.viewings.map((one) => `${about.titleId} ${one.seasonNumber}`) : [],
    ),
  );
  const items = itemsOf(list.data, keyOf).filter((item) => !logged.has(keyOf(item)));

  return (
    <Part
      heading={m.new_seasons_heading()}
      list={list}
      more={m.load_more_seasons()}
      done={m.load_done_seasons()}
    >
      {items.length === 0 ? (
        <div className={styles.blank}>
          <BlankStub>
            <p>{m.new_seasons_none()}</p>
          </BlankStub>
        </div>
      ) : (
        <ul className={stubs.list.list}>
          {items.map((item) => (
            <li key={keyOf(item)} className={stubs.entry.list}>
              <Arrival item={item} />
            </li>
          ))}
        </ul>
      )}
    </Part>
  );
}
