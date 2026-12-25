import { type RefObject, useEffect, useRef } from 'react';
import { Button } from '../../components/button.tsx';
import { m } from '../../paraglide/messages.js';
import * as styles from './settings.css.ts';

/**
 * The next page of a list, if there is one. Focus then goes to the first row that is new,
 * where one reads on, as this button is gone after the last page.
 */
export function ShowMore({
  list,
  place,
}: {
  /** What holds the rows, each of which has a heading of the third level. */
  place: RefObject<HTMLElement | null>;
  list: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    error: Error | null;
    fetchNextPage: () => unknown;
  };
}) {
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, error, fetchNextPage } = list;
  /** How many there were when more were asked for, until they are here. */
  const before = useRef<number>(null);

  useEffect(() => {
    if (isFetchingNextPage || isFetchNextPageError || before.current === null) return;
    const all = [...(place.current?.querySelectorAll('h3') ?? [])];
    (all[before.current] ?? all.at(-1))?.focus();
    before.current = null;
  }, [isFetchingNextPage, isFetchNextPageError, place]);

  return (
    <div className={styles.answer}>
      <p role="status" className={styles.status}>
        {isFetchingNextPage && m.loading()}
      </p>
      <p role="alert" className={styles.failure}>
        {isFetchNextPageError && error?.message}
      </p>
      {hasNextPage && (
        <Button
          kind="quiet"
          pending={isFetchingNextPage}
          onClick={() => {
            before.current = place.current?.querySelectorAll('h3').length ?? 0;
            fetchNextPage();
          }}
        >
          {m.show_earlier()}
        </Button>
      )}
    </div>
  );
}
