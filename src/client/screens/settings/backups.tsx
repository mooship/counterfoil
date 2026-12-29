import { queryOptions, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button } from '../../components/button.tsx';
import { formatDay } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { api, ask } from '../../server/api.ts';
import { answered } from '../../server/queries.ts';
import { useIsOnline, Waiting } from '../../states/states.tsx';
import * as styles from './settings.css.ts';

const lastBackupQuery = queryOptions({
  queryKey: ['last-backup'],
  queryFn: () => answered(ask(api.settings.backup.$get())),
});

export function Backups() {
  const { data, isError, error, isRefetchError, refetch } = useQuery(lastBackupQuery);
  const heading = useRef<HTMLHeadingElement>(null);
  // Offline there is a notice of its own, and nothing to try.
  const isStale = useIsOnline() && isRefetchError;

  function retry() {
    // The button goes while it is asked for again, and once it has done its work.
    heading.current?.focus();
    refetch();
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.heading} ref={heading} tabIndex={-1}>
        {m.backups_heading()}
      </h2>
      <p>{m.backups_description()}</p>
      {data?.takenAt && <p>{m.backups_last({ when: formatDay(data.takenAt) })}</p>}
      {data?.isOverdue && (
        <p className={styles.current}>{data.takenAt ? m.backups_overdue() : m.backups_none()}</p>
      )}
      {!data && !isError && (
        <div className={styles.backupToCome}>
          <Waiting />
        </div>
      )}
      {!data && isError && (
        <div className={styles.answer}>
          <p role="alert">{error.message}</p>
          <Button kind="quiet" onClick={retry}>
            {m.try_again()}
          </Button>
        </div>
      )}
      {/* In the page before there is anything to say, so that it is announced. */}
      <div className={styles.answer}>
        <p role="status">{isStale && m.stale_notice()}</p>
        {isStale && (
          <Button kind="quiet" onClick={retry}>
            {m.try_again()}
          </Button>
        )}
      </div>
    </section>
  );
}
