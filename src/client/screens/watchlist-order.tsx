import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useState } from 'react';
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
import { useHeldInPlace } from './held-in-place.ts';
import { refused } from './log/save.ts';
import * as styles from './watchlist-order.css.ts';

type Way = 'top' | 'up' | 'down';

/** How long a move takes before the other buttons are shown to be unavailable, in ms. */
const SLOW_AFTER = 300;

const idOf = ({ stub }: ListedStub) => stub.id;

/** Or a notice far down a long list, by the row that was pressed, would not be seen. */
const bringIntoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: 'nearest' });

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

/** The whole watchlist, with each title moved by a button, and no dragging. */
function Order() {
  const list = useInfiniteQuery(watchlistQuery);
  const client = useQueryClient();
  const items = itemsOf(list.data, idOf);
  const { hasNextPage, isFetching, isError, fetchNextPage } = list;
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const isSlow = useIsSlow(isPending);
  const [said, setSaid] = useState('');
  const [pressed, setPressed] = useState<{ id: string; way: Way }>();
  const [moved, setMoved] = useState<string>();
  const [wasWhole, setWasWhole] = useState(false);
  const hold = useHeldInPlace(items.map(idOf).join(' '));

  // An order is of the whole list, so every page is asked for.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) fetchNextPage();
  }, [hasNextPage, isFetching, isError, fetchNextPage]);

  // Once all of it has been drawn, a page that is added later must not take the rows away.
  const isWhole = wasWhole || (list.data !== undefined && !hasNextPage);
  if (isWhole !== wasWhole) setWasWhole(isWhole);

  function move(item: ListedStub, at: number, way: Way, button: HTMLElement) {
    if (isPending) return;
    const id = idOf(item);
    // What it is to follow: nothing at the top, or else what will be above it.
    const after = { top: undefined, up: items[at - 2], down: items[at + 1] }[way]?.title.id;
    const json = { titleIds: [item.title.id], ...(after !== undefined && { after }) };
    hold(button, way === 'top');
    setPressed({ id, way });
    setSaid('');
    attempt(async () => {
      const answer = await write(json, (header) => api.watchlist.order.$post({ json, header }));
      if (!answer.ok) throw refused(answer.error);
      // Said only of the list as it has been read again, which the notice covers if it was not.
      const { queryKey } = watchlistQuery;
      if (client.getQueryState(queryKey)?.status === 'error') return;
      const now = itemsOf(client.getQueryData(queryKey), idOf);
      const place = now.findIndex((each) => idOf(each) === id);
      if (place < 0) return;
      setMoved(id);
      const said = { place: formatNumber(place + 1), total: formatNumber(now.length) };
      setSaid(m.moved_to({ name: item.title.name, ...said }));
    });
  }

  const problem = failure?.message ?? (isWhole && isError ? list.error.message : undefined);
  const notice = problem !== undefined && (
    <div ref={bringIntoView} className={styles.notice}>
      <p role="alert">{problem}</p>
      {isError && (
        <Button kind="quiet" onClick={() => list.refetch()}>
          {m.try_again()}
        </Button>
      )}
    </div>
  );

  return (
    <>
      <p role="status" className={visuallyHidden}>
        {said}
      </p>
      {!items.some((item) => idOf(item) === pressed?.id) && notice}
      {isWhole ? (
        <ol className={styles.list}>
          {items.map((item, at) => (
            <Row
              key={idOf(item)}
              name={item.title.name}
              isFirst={at === 0}
              isLast={at === items.length - 1}
              isMoved={moved === idOf(item)}
              notice={pressed?.id === idOf(item) && notice}
              isPending={(way) => isPending && pressed?.id === idOf(item) && pressed.way === way}
              isWaiting={isSlow}
              onMove={(way, button) => move(item, at, way, button)}
            />
          ))}
        </ol>
      ) : isError ? (
        <>
          <p role="alert">{list.error.message}</p>
          <Button kind="quiet" onClick={() => list.refetch()}>
            {m.try_again()}
          </Button>
        </>
      ) : (
        <Waiting drawn="part" />
      )}
    </>
  );
}

function Row({
  name,
  isFirst,
  isLast,
  isMoved,
  notice,
  isPending,
  isWaiting,
  onMove,
}: {
  name: string;
  isFirst: boolean;
  isLast: boolean;
  /** It is the one that moved last, and is marked so. */
  isMoved: boolean;
  notice: ReactNode;
  isPending: (way: Way) => boolean;
  /** A move is being made, and no other can be. */
  isWaiting: boolean;
  onMove: (way: Way, button: HTMLElement) => void;
}) {
  const id = useId();
  const ways = [
    ['top', m.move_top(), isFirst],
    ['up', m.move_up(), isFirst],
    ['down', m.move_down(), isLast],
  ] as const;

  return (
    <li className={isMoved ? `${styles.row} ${styles.moved}` : styles.row}>
      <p id={id} className={styles.name}>
        {name}
      </p>
      <div className={styles.moves}>
        {ways.map(([way, label, isAtEnd]) => (
          <Button
            key={way}
            kind="quiet"
            describedBy={id}
            isUnavailable={isAtEnd || (isWaiting && !isPending(way))}
            pending={isPending(way)}
            onClick={(event) => onMove(way, event.currentTarget)}
          >
            {label}
          </Button>
        ))}
      </div>
      {notice}
    </li>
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
