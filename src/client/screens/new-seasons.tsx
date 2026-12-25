import { Link } from '@tanstack/react-router';
import { stubColourFor } from '#domain/stub-colour.ts';
import { StubRow } from '../components/stub-row.tsx';
import { formatDate, formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { NewSeason } from '../server/up-next-queries.ts';
import { useTitleLink } from './listed-ticket.tsx';
import * as stubs from './stubs.css.ts';
import { itemsOf, type List, Part } from './up-next-part.tsx';

function when({ season: { premieredOn }, isDue }: NewSeason): string {
  if (premieredOn === null) return m.season_undated();
  return (isDue ? m.season_due : m.season_premiered)({ date: formatDate(premieredOn, 'day') });
}

function Arrival({ item }: { item: NewSeason }) {
  const { title, season } = item;
  const { isOpen: _, ...linkTo } = useTitleLink(title.id);

  return (
    <StubRow
      name={title.name}
      // The date is the longer, and has the wider column of a row on a wide screen.
      details={when(item)}
      status={m.season_number({ number: formatNumber(season.number) })}
      colour={stubColourFor(title.id)}
      headingLevel={3}
      link={(cover) => <Link {...linkTo} {...cover} />}
    />
  );
}

/** There only when there is something new, or when that could not be found out. */
export function NewSeasons({ list }: { list: List<NewSeason> }) {
  const keyOf = ({ title, season }: NewSeason) => `${title.id} ${season.number}`;
  const items = itemsOf(list, keyOf);
  if (items.length === 0 && (list.data || list.errorUpdateCount === 0)) return null;

  return (
    <Part
      heading={m.new_seasons_heading()}
      list={list}
      more={m.load_more_seasons()}
      done={m.load_done_seasons()}
    >
      <ul className={stubs.list.list}>
        {items.map((item) => (
          <li key={keyOf(item)} className={stubs.entry.list}>
            <Arrival item={item} />
          </li>
        ))}
      </ul>
    </Part>
  );
}
