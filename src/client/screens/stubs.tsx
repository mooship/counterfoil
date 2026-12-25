import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { stubColourFor } from '#domain/stub-colour.ts';
import { button } from '../components/button.css.ts';
import { BlankStub, Stub } from '../components/stub.tsx';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { type ListedStub, stubsQuery } from '../server/queries.ts';
import { StaleNotice } from '../states/states.tsx';
import * as styles from './screens.css.ts';

const statuses = {
  want: m.status_want,
  watching: m.status_watching,
  watched: m.status_watched,
  paused: m.status_paused,
  dropped: m.status_dropped,
};

function detailsOf({ kind, year, endYear }: ListedStub['title']): string {
  if (kind === 'film') return year === null ? m.kind_film() : m.kind_film_year({ year });
  if (year === null) return m.kind_series();
  return endYear === null || endYear === year
    ? m.kind_series_year({ year })
    : m.kind_series_years({ from: year, to: endYear });
}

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
            {items.map(({ title, stub }) => (
              <li key={stub.id}>
                <Stub
                  name={title.name}
                  details={detailsOf(title)}
                  status={statuses[stub.status]()}
                  rating={
                    stub.rating === null
                      ? undefined
                      : {
                          value: formatNumber(stub.rating),
                          outOf: m.rating_out_of(),
                          label: m.rating_label({ rating: formatNumber(stub.rating) }),
                        }
                  }
                  colour={stub.colour ?? stubColourFor(title.id)}
                  torn={stub.status === 'watched'}
                  headingLevel={2}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** One blank ticket for each way of putting something in. */
function EmptyLibrary() {
  return (
    <div className={styles.empty}>
      <p className={styles.lead}>{m.empty_title()}</p>
      <BlankStub>
        <section className={styles.way}>
          <h2 className={styles.wayHeading}>{m.empty_add_heading()}</h2>
          <p>{m.empty_add()}</p>
          <Link to="/add" resetScroll={false} className={button({ kind: 'primary' })}>
            {m.empty_add_action()}
          </Link>
        </section>
      </BlankStub>
      <BlankStub>
        <section className={styles.way}>
          <h2 className={styles.wayHeading}>{m.empty_connect_heading()}</h2>
          <p>{m.empty_connect()}</p>
          <code className={styles.address}>{`${location.origin}/mcp`}</code>
        </section>
      </BlankStub>
    </div>
  );
}
