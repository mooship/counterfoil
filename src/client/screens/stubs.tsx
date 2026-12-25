import { useSuspenseQuery } from '@tanstack/react-query';
import { BlankStub } from '../components/stub.tsx';
import { m } from '../paraglide/messages.js';
import { stubsQuery } from '../server/queries.ts';
import { StaleNotice } from '../states/states.tsx';
import { ListedTicket } from './listed-ticket.tsx';
import * as styles from './screens.css.ts';

export function StubsScreen() {
  const { data, isRefetchError, refetch } = useSuspenseQuery(stubsQuery);
  const { items, next } = data;

  return (
    <>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      {items.length === 0 ? (
        <EmptyLibrary />
      ) : (
        <>
          <p className={styles.count}>
            {next === null
              ? m.stubs_count({ count: items.length })
              : m.stubs_first({ count: items.length })}
          </p>
          <ul className={styles.stubs}>
            {items.map((item) => (
              <li key={item.stub.id}>
                <ListedTicket {...item} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** Only what works today: there is no way yet to put anything in. */
function EmptyLibrary() {
  return (
    <div className={styles.empty}>
      <h2 className={styles.lead}>{m.empty_title()}</h2>
      <BlankStub>
        <section className={styles.way}>
          <h3 className={styles.wayHeading}>{m.empty_connect_heading()}</h3>
          <p>{m.empty_connect()}</p>
          <code className={styles.address}>{`${location.origin}/mcp`}</code>
        </section>
      </BlankStub>
    </div>
  );
}
