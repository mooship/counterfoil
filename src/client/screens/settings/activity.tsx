import { useSuspenseInfiniteQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Detail, Row, Rows } from '../../components/rows.tsx';
import { ShowMore } from '../../components/show-more.tsx';
import {
  formatDateTime,
  formatLocalDate,
  formatNumber,
  formatTime,
  isolated,
} from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import { messageFor } from '../../server/refusals.ts';
import { changesQuery } from '../../server/settings.ts';
import { useWrite } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { EmptyState, StaleNotice } from '../../states/states.tsx';
import { ActionLabel } from './action-label.tsx';
import { isUndo, type ListedWrite, type Part, partsOf, writesIn } from './describe-write.ts';
import * as styles from './settings.css.ts';

function byDay(writes: readonly ListedWrite[], now: Date) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const names = new Map([
    [formatLocalDate(yesterday), m.day_yesterday()],
    [formatLocalDate(now), m.day_today()],
  ]);
  const days = new Map<string, ListedWrite[]>();
  for (const write of writes) {
    const day = formatLocalDate(write.at);
    days.set(day, [...(days.get(day) ?? []), write]);
  }
  return [...days].map(([day, ofDay]) => ({ day: names.get(day) ?? day, writes: ofDay }));
}

/** Who made it. An app is always said to be one, whatever it calls itself. */
function authorOf({ changes }: ListedWrite, time: string): string {
  const [change] = changes;
  // The scheduled job, which nobody asked. Its changes are stored as the owner's.
  if (change?.operation === 'find_record') return m.by_counterfoil({ time });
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
  const [refusal, setRefusal] = useState<Refusal>();
  const place = useRef<HTMLDivElement>(null);

  return (
    <div className={styles.screen} ref={place}>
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
                refusal={refusal?.changeId === write.changeId ? refusal : undefined}
                blocker={writes.find(({ changes }) =>
                  changes.some(({ id }) => id === refusal?.blockedBy),
                )}
                onRefusal={setRefusal}
              />
            ))}
          </Rows>
        </section>
      ))}
      <ShowMore list={list} place={place} label={m.show_earlier()} loadingLabel={m.loading()} />
    </div>
  );
}

/** Why a change was not undone. Only the last one is kept, as an undo since can have answered it. */
type Refusal =
  | {
      changeId: string;
      message: string;
      /** The newer change that is in the way. */
      blockedBy?: string | undefined;
    }
  | undefined;

function WriteRow({
  write,
  refusal,
  blocker,
  onRefusal,
}: {
  write: ListedWrite;
  refusal: Refusal;
  blocker: ListedWrite | undefined;
  onRefusal: (refusal: Refusal) => void;
}) {
  const { changeId } = write;
  // Known from the answer too, in case the list cannot be read again.
  const [isDone, setIsDone] = useState(false);
  const isUndone = write.isUndone || isDone;
  const heading = useRef<HTMLHeadingElement>(null);
  const send = useWrite();
  const { isPending, attempt } = useAttempt();
  const parts = partsOf(write);

  function undo() {
    // Of any row: whatever is pressed next may make it untrue.
    onRefusal(undefined);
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
      const blockedBy = 'blockedBy' in error ? error.blockedBy?.changeId : undefined;
      onRefusal({ changeId, message: messageFor(error), blockedBy });
    });
  }

  return (
    <Row
      name={headingOf(parts)}
      isTitle={parts.length === 1 && parts[0]?.isTitle === true}
      headingLevel={3}
      headingRef={heading}
      action={
        !isUndone && (
          <Button kind="quiet" pending={isPending} onClick={undo}>
            <ActionLabel short={m.undo()} full={undoLabel(write, parts)} />
          </Button>
        )
      }
    >
      <WriteWords write={write} parts={parts} />
      <Detail>{authorOf(write, formatTime(write.at))}</Detail>
      <p role="status" className={styles.undone}>
        {isPending && m.undoing()}
        {!isPending && isUndone && m.undone()}
      </p>
      <div role="alert" className={styles.status}>
        {refusal && !isUndone && (
          <div className={styles.blocked}>
            <p className={styles.failure}>{blocker ? m.undo_blocked() : refusal.message}</p>
            {blocker && <Blocker write={blocker} />}
          </div>
        )}
      </div>
    </Row>
  );
}

const headingOf = (parts: readonly Part[]) =>
  parts.length === 1 && parts[0] ? parts[0].name : m.change_of_many({ count: parts.length });

function undoLabel(write: ListedWrite, parts: readonly Part[]): string {
  const [first] = parts;
  if (first && parts.length === 1) {
    return m.undo_label({ what: isolated(first.name), did: told(write, first) });
  }
  const names = parts.slice(0, MOST_SHOWN).map(({ name }) => isolated(name));
  const said = names.join(', ');
  const more = parts.length - names.length;
  if (more === 0) return m.undo_many_label({ count: parts.length, names: said });
  return m.undo_more_label({
    count: formatNumber(parts.length),
    names: said,
    more: formatNumber(more),
  });
}

const told = (write: ListedWrite, { did }: Part) =>
  [...(isUndo(write) ? [m.did_undo()] : []), ...did].join(' ');

/** How many titles of one write are shown before the others are asked for. */
const MOST_SHOWN = 3;

function WriteWords({ write, parts }: { write: ListedWrite; parts: readonly Part[] }) {
  const [first] = parts;
  if (first && parts.length === 1) return <p>{told(write, first)}</p>;
  const more = parts.slice(MOST_SHOWN);
  return (
    <>
      {isUndo(write) && <p>{m.did_undo()}</p>}
      <Parts parts={parts.slice(0, MOST_SHOWN)} />
      {more.length > 0 && (
        <details>
          <summary className={styles.more}>{m.more_titles({ count: more.length })}</summary>
          <Parts parts={more} />
        </details>
      )}
    </>
  );
}

function Parts({ parts }: { parts: readonly Part[] }) {
  return (
    <dl className={styles.parts}>
      {parts.map(({ id, name, did }) => (
        <div key={id}>
          <dt className={styles.part}>{name}</dt>
          <dd className={styles.done}>{did.join(' ')}</dd>
        </div>
      ))}
    </dl>
  );
}

function Blocker({ write }: { write: ListedWrite }) {
  const parts = partsOf(write);
  return (
    <>
      <p>
        <strong>{headingOf(parts)}</strong>
      </p>
      <WriteWords write={write} parts={parts} />
      <Detail>{authorOf(write, formatDateTime(write.at))}</Detail>
    </>
  );
}
