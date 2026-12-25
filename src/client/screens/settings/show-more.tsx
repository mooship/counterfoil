import { Button } from '../../components/button.tsx';
import { m } from '../../paraglide/messages.js';
import * as styles from './settings.css.ts';

/** The next page of a list, if there is one. */
export function ShowMore({
  list,
}: {
  list: {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    error: Error | null;
    fetchNextPage: () => unknown;
  };
}) {
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, error, fetchNextPage } = list;
  return (
    <div className={styles.answer}>
      <p role="status" className={styles.status}>
        {isFetchingNextPage && m.loading()}
      </p>
      <p role="alert" className={styles.failure}>
        {isFetchNextPageError && error?.message}
      </p>
      {hasNextPage && (
        <Button kind="quiet" pending={isFetchingNextPage} onClick={() => fetchNextPage()}>
          {m.show_earlier()}
        </Button>
      )}
    </div>
  );
}
