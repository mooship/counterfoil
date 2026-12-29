import { queryOptions, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button } from '../../components/button.tsx';
import { formatDay } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { api, ask } from '../../server/api.ts';
import { answered } from '../../server/queries.ts';
import { StaleNotice, Waiting } from '../../states/states.tsx';
import * as styles from './settings.css.ts';

const lastBackupQuery = queryOptions({
  queryKey: ['last-backup'],
  queryFn: () => answered(ask(api.settings.backup.$get())),
});

export function Backups() {
  const { data, isError, error, isRefetchError, refetch } = useQuery(lastBackupQuery);
  const heading = useRef<HTMLHeadingElement>(null);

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
      {!data && !isError && <Waiting />}
      {!data && isError && (
        <div className={styles.answer}>
          <p role="alert">{error.message}</p>
          <Button
            kind="quiet"
            onClick={() => {
              // This button goes while it is asked for again.
              heading.current?.focus();
              refetch();
            }}
          >
            {m.try_again()}
          </Button>
        </div>
      )}
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
    </section>
  );
}
