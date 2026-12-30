import { useInfiniteQuery } from '@tanstack/react-query';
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

/** The whole watchlist, with each title moved by a button, and no dragging. */
function Order() {
  const list = useInfiniteQuery(watchlistQuery);
  const items = itemsOf(list.data, ({ stub }) => stub.id);
  const { hasNextPage, isFetching, isError, fetchNextPage } = list;
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const [said, setSaid] = useState('');
  const [pressed, setPressed] = useState<string>();
  const button = useRef<HTMLElement>(null);

  // An order is of the whole list, so every page is asked for.
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) fetchNextPage();
  }, [hasNextPage, isFetching, isError, fetchNextPage]);

  // A row that changes place is taken out and put back, which can leave focus nowhere.
  const order = items.map(({ stub }) => stub.id).join(' ');
  useLayoutEffect(() => {
    const node = button.current;
    if (!order || !node?.isConnected) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.contains(node)) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
  }, [order]);

  function move(item: ListedStub, at: number, way: Way) {
    if (isPending) return;
    const to = { top: 0, up: at - 1, down: at + 1 }[way];
    // What it is to follow: nothing at the top, or else what will be above it.
    const after = { top: undefined, up: items[at - 2], down: items[at + 1] }[way]?.title.id;
    const json = { titleIds: [item.title.id], ...(after !== undefined && { after }) };
    setPressed(`${item.stub.id} ${way}`);
    setSaid('');
    attempt(async () => {
      const answer = await write(json, (header) => api.watchlist.order.$post({ json, header }));
      if (!answer.ok) throw refused(answer.error);
      const place = formatNumber(to + 1);
      setSaid(m.moved_to({ name: item.title.name, place, total: formatNumber(items.length) }));
    });
  }

  const isWhole = list.data !== undefined && !hasNextPage;

  return (
    <>
      <p role="status" className={visuallyHidden}>
        {said}
      </p>
      {failure && <p role="alert">{failure.message}</p>}
      {isWhole ? (
        <ol className={styles.list}>
          {items.map((item, at) => (
            <Row
              key={item.stub.id}
              name={item.title.name}
              isFirst={at === 0}
              isLast={at === items.length - 1}
              isPending={(way) => isPending && pressed === `${item.stub.id} ${way}`}
              onMove={(way, node) => {
                button.current = node;
                move(item, at, way);
              }}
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
  isPending,
  onMove,
}: {
  name: string;
  isFirst: boolean;
  isLast: boolean;
  isPending: (way: Way) => boolean;
  onMove: (way: Way, button: HTMLElement) => void;
}) {
  const id = useId();
  const ways = [
    ['top', m.move_top(), isFirst],
    ['up', m.move_up(), isFirst],
    ['down', m.move_down(), isLast],
  ] as const;

  return (
    <li className={styles.row}>
      <p id={id} className={styles.name}>
        {name}
      </p>
      <div className={styles.moves}>
        {ways.map(([way, label, isUnavailable]) => (
          <Button
            key={way}
            kind="quiet"
            describedBy={id}
            isUnavailable={isUnavailable}
            pending={isPending(way)}
            onClick={(event) => onMove(way, event.currentTarget)}
          >
            {label}
          </Button>
        ))}
      </div>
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
