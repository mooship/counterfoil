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
  rows = 'h3',
}: {
  /** What holds the rows. */
  place: RefObject<HTMLElement | null>;
  /** What of each row takes the focus: its heading of the third level, unless said. */
  rows?: string;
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

  // After any change, as rows that were held back arrive without a page being fetched.
  useEffect(() => {
    if (isFetchingNextPage || isFetchNextPageError || before.current === null) return;
    const all = [...(place.current?.querySelectorAll<HTMLElement>(rows) ?? [])];
    if (all.length <= before.current && hasNextPage) return;
    (all[before.current] ?? all.at(-1))?.focus();
    before.current = null;
  });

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
            before.current = place.current?.querySelectorAll(rows).length ?? 0;
            fetchNextPage();
          }}
        >
          {m.show_earlier()}
        </Button>
      )}
    </div>
  );
}
