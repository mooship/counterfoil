import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { type ReactNode, type Ref, useId } from 'react';
import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import { Waiting } from '../states/states.tsx';
import { LoadMore } from './load-more.tsx';
import { heading as headingStyle } from './stubs.css.ts';
import * as styles from './up-next.css.ts';

export type List<Item> = UseInfiniteQueryResult<InfiniteData<{ items: Item[] }>, Error>;

/** One of the lists of the screen, which waits and fails on its own. */
export function Part<Item>({
  heading,
  headingRef,
  list,
  more,
  done,
  children,
  foot,
  waiting = 'part',
  room,
}: {
  heading: string;
  headingRef?: Ref<HTMLHeadingElement>;
  list: List<Item>;
  more?: string;
  done?: string;
  /** Drawn once the list has arrived. */
  children: ReactNode;
  /** In place of what loads the next page as the end comes near. */
  foot?: ReactNode;
  /** What is drawn until then. */
  waiting?: 'part' | 'list' | 'ticket';
  /** What the ticket of `waiting` will say if the list is empty. */
  room?: string;
}) {
  const id = useId();

  return (
    <section className={styles.part} aria-labelledby={id}>
      <h2 ref={headingRef} id={id} tabIndex={-1} className={headingStyle}>
        {heading}
      </h2>
      {list.data ? (
        children
      ) : list.isError ? (
        <div className={styles.failed}>
          <p role="alert">{list.error.message}</p>
          <Button
            kind="quiet"
            onClick={() => {
              // The button is about to go, and focus with it.
              document.getElementById(id)?.focus({ preventScroll: true });
              list.refetch();
            }}
          >
            {m.try_again()}
          </Button>
        </div>
      ) : (
        <Waiting drawn={waiting} {...(room !== undefined && { room })} />
      )}
      {foot ?? (
        <LoadMore
          hasMore={list.hasNextPage}
          isLoading={list.isFetching}
          hasFailed={list.isFetchNextPageError}
          isComing={list.isFetchingNextPage}
          onLoad={() => list.fetchNextPage({ cancelRefetch: false })}
          {...(more !== undefined && { more })}
          {...(done !== undefined && { done })}
        />
      )}
    </section>
  );
}
