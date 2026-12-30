import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { Sheet } from '../components/sheet.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import { itemsOf, type ListedStub } from '../server/queries.ts';
import { watchlistQuery } from '../server/up-next-queries.ts';
import { useWrite } from '../server/write.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { Waiting } from '../states/states.tsx';
import { refused } from './log/save.ts';
import * as styles from './watchlist-order.css.ts';

type Way = 'top' | 'up' | 'down';
type Press = { id: string; way: Way };

/** How long moves take before the buttons are shown to be unavailable, in ms. */
const SLOW_AFTER = 1000;

const idOf = ({ stub }: ListedStub) => stub.id;

/** Whether an answer is taking long enough to say so, which most never do. */
function useIsSlow(isPending: boolean) {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    if (!isPending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [isPending]);
  return isSlow;
}

/** The whole watchlist, where one title is chosen and moved by buttons, and no dragging. */
function Order() {
  const list = useInfiniteQuery(watchlistQuery);
  const client = useQueryClient();
  const items = itemsOf(list.data, idOf);
  const { hasNextPage, isFetching, isError, fetchNextPage } = list;
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const isSlow = useIsSlow(isPending);
  const [said, setSaid] = useState('');
  const [chosen, setChosen] = useState<string>();
  const [wasWhole, setWasWhole] = useState(false);
  /** Presses that are not yet moves, the first of which is on its way. */
  const presses = useRef<Press[]>([]);
  const chosenRow = useRef<HTMLLabelElement>(null);
  const id = useId();
  const at = items.findIndex((item) => idOf(item) === chosen);

  // An order is of the whole list, so every page is asked for.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) fetchNextPage();
  }, [hasNextPage, isFetching, isError, fetchNextPage]);

  // Once all of it has been drawn, a page that is added later must not take the rows away.
  const isWhole = wasWhole || (list.data !== undefined && !hasNextPage);
  if (isWhole !== wasWhole) setWasWhole(isWhole);

  useLayoutEffect(() => {
    if (at >= 0) chosenRow.current?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  /** One move, worked out from the list as it now is. */
  async function move({ id, way }: Press) {
    const { queryKey } = watchlistQuery;
    const read = () => itemsOf(client.getQueryData(queryKey), idOf);
    const before = read();
    const from = before.findIndex((each) => idOf(each) === id);
    const item = before[from];
    // Gone, or already as far as it goes.
    if (!item || from === (way === 'down' ? before.length - 1 : 0)) return;
    // What it is to follow: nothing at the top, or else what will be above it.
    const after = { top: undefined, up: before[from - 2], down: before[from + 1] }[way]?.title.id;
    const json = { titleIds: [item.title.id], ...(after !== undefined && { after }) };
    setSaid('');
    const answer = await write(json, (header) => api.watchlist.order.$post({ json, header }));
    if (!answer.ok) throw refused(answer.error);
    // Said only of the list as it has been read again, which the notice covers if it was not.
    if (client.getQueryState(queryKey)?.status === 'error') {
      presses.current = [];
      return;
    }
    const now = read();
    const place = now.findIndex((each) => idOf(each) === id);
    if (place < 0) return;
    const where = { place: formatNumber(place + 1), total: formatNumber(now.length) };
    setSaid(m.moved_to({ name: item.title.name, ...where }));
  }

  /** A press while another move is on its way waits its turn, so that none is lost. */
  function press(way: Way) {
    if (chosen === undefined) return;
    presses.current.push({ id: chosen, way });
    if (presses.current.length > 1) return;
    attempt(async () => {
      for (let next = presses.current[0]; next; next = presses.current[0]) {
        await move(next).catch((error: unknown) => {
          presses.current = [];
          throw error;
        });
        presses.current.shift();
      }
    });
  }

  const retry = (
    <Button kind="quiet" onClick={() => list.refetch()}>
      {m.try_again()}
    </Button>
  );

  if (!isWhole) {
    return isError ? (
      <>
        <p role="alert">{list.error.message}</p>
        {retry}
      </>
    ) : (
      <Waiting drawn="part" />
    );
  }

  const problem = failure?.message ?? (isError ? list.error.message : undefined);
  const ways = [
    ['top', m.move_top(), at === 0],
    ['up', m.move_up(), at === 0],
    ['down', m.move_down(), at === items.length - 1],
  ] as const;

  return (
    <>
      <p role="status" className={visuallyHidden}>
        {said}
      </p>
      <div className={styles.list} role="radiogroup" aria-label={m.watchlist_heading()}>
        {items.map((item, place) => (
          <label key={idOf(item)} ref={place === at ? chosenRow : undefined} className={styles.row}>
            <input
              type="radio"
              className={styles.circle}
              name={id}
              checked={place === at}
              onChange={() => setChosen(idOf(item))}
            />
            <span className={styles.place}>{formatNumber(place + 1)}</span>
            <span id={`${id}-${idOf(item)}`} className={styles.name}>
              {item.title.name}
            </span>
          </label>
        ))}
      </div>
      <div className={styles.foot}>
        {problem === undefined ? (
          // Keeps its room once a title is chosen, or a sheet in the middle would move.
          <p id={`${id}-hint`} className={at < 0 ? styles.hint : styles.hintDone}>
            {m.order_choose()}
          </p>
        ) : (
          <div className={styles.notice}>
            <p role="alert">{problem}</p>
            {isError && retry}
          </div>
        )}
        <div className={styles.moves}>
          {ways.map(([way, label, isAtEnd]) => (
            <Button
              key={way}
              kind="quiet"
              describedBy={at < 0 ? `${id}-hint` : `${id}-${chosen}`}
              isUnavailable={at < 0 || isAtEnd || isSlow}
              onClick={() => press(way)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Opened from Up next, over the list that it orders. */
export function WatchlistOrder({
  sheet,
}: {
  sheet: { open: boolean; onOpenChange: (open: boolean) => void };
}) {
  return (
    <Sheet {...sheet} title={m.order_heading()} closeLabel={m.close()} isTall>
      <Order />
    </Sheet>
  );
}
