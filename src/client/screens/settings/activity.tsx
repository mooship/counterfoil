import { useSuspenseInfiniteQuery } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Detail, Row, Rows } from '../../components/rows.tsx';
import { formatDate, formatDateTime, formatTime, isolated } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import { changesQuery, refusalOf, useWrite } from '../../server/settings.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { EmptyState, StaleNotice } from '../../states/states.tsx';
import { ActionLabel } from './action-label.tsx';
import { describeWrite, type ListedWrite, subjectOf, writesIn } from './describe-write.ts';
import * as styles from './settings.css.ts';
import { ShowMore } from './show-more.tsx';

function byDay(writes: readonly ListedWrite[], now: Date) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const names = new Map([
    [formatDate(yesterday), m.day_yesterday()],
    [formatDate(now), m.day_today()],
  ]);
  const days = new Map<string, ListedWrite[]>();
  for (const write of writes) {
    const day = formatDate(write.at);
    days.set(day, [...(days.get(day) ?? []), write]);
  }
  return [...days].map(([day, ofDay]) => ({ day: names.get(day) ?? day, writes: ofDay }));
}

/** Who made it. An app is always said to be one, whatever it calls itself. */
function authorOf({ changes }: ListedWrite, time: string): string {
  const [change] = changes;
  if (change?.actor !== 'assistant') return m.by_owner({ time });
  return change.clientName === null
    ? m.by_unnamed_app({ time })
    : m.by_app({ name: isolated(change.clientName), time });
}

export function ActivityScreen() {
  const list = useSuspenseInfiniteQuery(changesQuery);
  const { data, dataUpdatedAt, hasNextPage, isRefetchError, refetch } = list;
  const writes = writesIn(
    data.pages.flatMap(({ items }) => items),
    hasNextPage,
  );
  const [blocked, setBlocked] = useState<Blocked>();

  return (
    <div className={styles.screen}>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      {writes.length === 0 ? (
        <EmptyState title={m.activity_empty_title()}>
          <p>{m.activity_empty()}</p>
        </EmptyState>
      ) : (
        <p>{m.activity_intro()}</p>
      )}
      {byDay(writes, new Date(dataUpdatedAt)).map(({ day, writes: ofDay }) => (
        <section key={day} className={styles.section}>
          <h2 className={styles.heading}>{day}</h2>
          <Rows>
            {ofDay.map((write) => (
              <WriteRow
                key={write.changeId}
                write={write}
                blocker={
                  blocked?.changeId === write.changeId
                    ? writes.find(({ changes }) => changes.some(({ id }) => id === blocked.by))
                    : undefined
                }
                onBlocked={(by) =>
                  setBlocked(by === undefined ? undefined : { changeId: write.changeId, by })
                }
              />
            ))}
          </Rows>
        </section>
      ))}
      <ShowMore list={list} />
    </div>
  );
}

/** A change that was not undone, and the newer one that is in the way. */
type Blocked = { changeId: string; by: string } | undefined;

function WriteRow({
  write,
  blocker,
  onBlocked,
}: {
  write: ListedWrite;
  blocker: ListedWrite | undefined;
  onBlocked: (by: string | undefined) => void;
}) {
  const { changeId } = write;
  // Known from the answer too, in case the list cannot be read again.
  const [isDone, setIsDone] = useState(false);
  const isUndone = write.isUndone || isDone;
  const heading = useRef<HTMLHeadingElement>(null);
  const send = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const did = describeWrite(write).join(' ');
  const what = subjectOf(write);

  function undo() {
    onBlocked(undefined);
    attempt(async () => {
      const json = { changeId };
      // By the time of the answer the list has been read again, so what is in the way is in it.
      const answer = await send(json, (header) => api.changes.undo.$post({ json, header }));
      if (answer.ok) {
        setIsDone(true);
        // The button is gone.
        heading.current?.focus({ preventScroll: true });
        return;
      }
      const { error } = answer;
      if ('blockedBy' in error && error.blockedBy) onBlocked(error.blockedBy.changeId);
      throw refusalOf(error);
    });
  }

  return (
    <Row
      name={what}
      isTitle={write.changes.some(({ title }) => title !== null)}
      headingLevel={3}
      headingRef={heading}
      action={
        !isUndone && (
          <Button kind="quiet" pending={isPending} onClick={undo}>
            <ActionLabel short={m.undo()} full={m.undo_label({ what: isolated(what), did })} />
          </Button>
        )
      }
    >
      <p>{did}</p>
      <Detail>{authorOf(write, formatTime(write.at))}</Detail>
      <p role="status" className={styles.undone}>
        {isPending && m.undoing()}
        {!isPending && isUndone && m.undone()}
      </p>
      <div role="alert" className={styles.status}>
        {failure && !isUndone && (
          <Refused message={blocker ? m.undo_blocked() : failure.message}>
            {blocker && (
              <>
                <p>
                  <strong>{subjectOf(blocker)}</strong>
                </p>
                <p>{describeWrite(blocker).join(' ')}</p>
                <Detail>{authorOf(blocker, formatDateTime(blocker.at))}</Detail>
              </>
            )}
          </Refused>
        )}
      </div>
    </Row>
  );
}

function Refused({ message, children }: { message: string; children: ReactNode }) {
  return (
    <div className={styles.blocked}>
      <p className={styles.failure}>{message}</p>
      {children}
    </div>
  );
}
