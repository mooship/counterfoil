import { type QueryClient, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { Sheet } from '../components/sheet.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { SLOW_AFTER } from '../frame/use-fetched.ts';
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

/** One press: which title, and which way. Where it leads is settled when its turn comes. */
type Step = { id: string; way: Way };

/** How long a move takes before the buttons are shown to be unavailable, in ms. */
const WAIT_AFTER = 1000;

/** The last move of each cache, which the next waits for: from a sheet opened again, too. */
const lastMoves = new WeakMap<QueryClient, Promise<unknown>>();

const idOf = ({ stub }: ListedStub) => stub.id;

/** Whether this move has been on its way for so long. Nought is no move. */
function useIsPast(move: number, ms: number) {
  const [isPast, setPast] = useState(false);
  useEffect(() => {
    if (!move) return;
    const timer = setTimeout(() => setPast(true), ms);
    return () => {
      clearTimeout(timer);
      setPast(false);
    };
  }, [move, ms]);
  return isPast;
}

/** The whole watchlist, where one title is chosen and moved by buttons, and no dragging. */
function Order({ isOpen }: { isOpen: boolean }) {
  const list = useInfiniteQuery(watchlistQuery);
  const client = useQueryClient();
  const items = itemsOf(list.data, idOf);
  const { hasNextPage, isFetching, isError, fetchNextPage } = list;
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  /** How many moves have been sent, by which each has its own time to answer. */
  const [sent, setSent] = useState(0);
  const isSlow = useIsPast(isPending ? sent : 0, SLOW_AFTER);
  const isStuck = useIsPast(isPending ? sent : 0, WAIT_AFTER);
  const [said, setSaid] = useState('');
  const [chosen, setChosen] = useState<string>();
  const [wasWhole, setWasWhole] = useState(false);
  /** The presses that have not had their turn, in the order made. */
  const waiting = useRef<Step[]>([]);
  const isTaking = useRef(false);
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

  const problem = failure?.message ?? (isWhole && isError ? list.error.message : undefined);

  // Also when something is said under the list, which leaves it less room.
  useLayoutEffect(() => {
    if (at >= 0 || problem) chosenRow.current?.scrollIntoView({ block: 'nearest' });
  }, [at, problem]);

  // What waits is dropped once the sheet is closed, or gone with its screen.
  useEffect(() => {
    const drop = () => {
      waiting.current = [];
    };
    if (!isOpen) drop();
    return drop;
  }, [isOpen]);

  /** One request, which takes a title one step in the list as it now is. */
  async function move({ id, way }: Step) {
    const { queryKey } = watchlistQuery;
    const read = () => itemsOf(client.getQueryData(queryKey), idOf);
    const before = read();
    const from = before.findIndex((each) => idOf(each) === id);
    const item = before[from];
    const to = { top: 0, up: from - 1, down: from + 1 }[way];
    // Gone from the list, or with nowhere to go that way.
    if (!item || to === from || to < 0 || to >= before.length) return;
    // What it is to follow: what will be above it, or nothing at the top.
    const after = before.filter((each) => each !== item)[to - 1]?.title.id;
    const json = { titleIds: [item.title.id], ...(after !== undefined && { after }) };
    setSaid('');
    setSent((count) => count + 1);
    const answer = await write(
      json,
      (header) => api.watchlist.order.$post({ json, header }),
      item.title.id,
    );
    if (!answer.ok) throw refused(answer.error);
    // Said only of the list as it has been read again, which the notice covers if it was not.
    if (client.getQueryState(queryKey)?.status === 'error') {
      waiting.current = [];
      return;
    }
    const now = read();
    const reached = now.findIndex((each) => idOf(each) === id);
    if (reached < 0) return;
    const where = { place: formatNumber(reached + 1), total: formatNumber(now.length) };
    setSaid(m.moved_to({ name: item.title.name, ...where }));
  }

  /** Gives each press that waits its turn, one at a time. */
  async function takeSteps() {
    while (waiting.current.length > 0) {
      const turn = (lastMoves.get(client) ?? Promise.resolve()).then(() => {
        // Taken only now, so that one that was dropped while it waited is not sent.
        const step = waiting.current.shift();
        return step && move(step);
      });
      lastMoves.set(
        client,
        turn.catch(() => {}),
      );
      await turn;
    }
  }

  function press(way: Way) {
    if (chosen === undefined) return;
    waiting.current.push({ id: chosen, way });
    if (isTaking.current) return;
    isTaking.current = true;
    attempt(() =>
      takeSteps()
        .catch((error: unknown) => {
          waiting.current = [];
          throw error;
        })
        .finally(() => {
          isTaking.current = false;
        }),
    );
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

  const ways = [
    ['top', m.move_top(), at === 0],
    ['up', m.move_up(), at === 0],
    ['down', m.move_down(), at === items.length - 1],
  ] as const;

  return (
    <>
      <p role="status" className={visuallyHidden}>
        {isSlow ? m.moving() : said}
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
          <p id={`${id}-hint`} className={at < 0 || isSlow ? styles.hint : styles.hintDone}>
            {isSlow ? m.moving() : m.order_choose()}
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
              // While a move is on its way, where the title will be is not yet known.
              isUnavailable={at < 0 || (isAtEnd && !isPending) || isStuck}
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
      <Order isOpen={sheet.open} />
    </Sheet>
  );
}
