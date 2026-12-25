import { type RefObject, useEffect, useRef } from 'react';
import { Button } from './button.tsx';
import * as styles from './show-more.css.ts';

/**
 * The next page of a list, if there is one. Focus then goes to the first row that is new,
 * where one reads on, as this button is gone after the last page.
 */
export function ShowMore({
  list,
  place,
  rows = 'h3',
  label,
  loadingLabel,
}: {
  label: string;
  loadingLabel: string;
  /** What holds the rows. */
  place: RefObject<HTMLElement | null>;
  /** What of each row takes the focus: its heading of the third level, unless said. */
  rows?: string;
  list: {
    data: { pages: readonly unknown[] } | undefined;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    error: Error | null;
    fetchNextPage: () => unknown;
  };
}) {
  const { data, hasNextPage, isFetchingNextPage, isFetchNextPageError, error, fetchNextPage } =
    list;
  const pages = data?.pages.length ?? 0;
  /** How much there was when more was asked for, until it is here. */
  const before = useRef<{ rows: number; pages: number }>(null);

  // After any change, as rows that were held back arrive without a page being fetched.
  useEffect(() => {
    const asked = before.current;
    if (!asked || isFetchingNextPage) return;
    const all = [...(place.current?.querySelectorAll<HTMLElement>(rows) ?? [])];
    const added = all.length > asked.rows;
    if (!added && hasNextPage && pages === asked.pages && !isFetchNextPageError) return;
    // A failure, or a page that adds nothing, ends the wait: focus must not jump later.
    if (!isFetchNextPageError && (added || !hasNextPage)) {
      (all[asked.rows] ?? all.at(-1))?.focus();
    }
    before.current = null;
  });

  return (
    <div className={styles.answer}>
      <p role="status" className={styles.status}>
        {isFetchingNextPage && loadingLabel}
      </p>
      <p role="alert" className={styles.failure}>
        {isFetchNextPageError && error?.message}
      </p>
      {hasNextPage && (
        <Button
          kind="quiet"
          pending={isFetchingNextPage}
          onClick={() => {
            before.current = { rows: place.current?.querySelectorAll(rows).length ?? 0, pages };
            fetchNextPage();
          }}
        >
          {label}
        </Button>
      )}
    </div>
  );
}
