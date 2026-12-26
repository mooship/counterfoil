import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../components/button.tsx';
import { Detail, Row, Rows } from '../components/rows.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { type Change, isUnderWay, stateOf } from '../offline/change.ts';
import { saidOf } from '../offline/pending.ts';
import { shownNow, useQueue } from '../offline/queue.ts';
import { sendable, without } from '../offline/queue-order.ts';
import { correct, flush, takeExisting, undo } from '../offline/send.ts';
import { changeRefused, wordsFor } from '../offline/words.ts';
import { m } from '../paraglide/messages.js';
import { titleQuery } from '../server/queries.ts';
import { RequestFailed } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { useIsOnline } from '../states/states.tsx';
import { useLogForm } from './log/use-log-form.tsx';
import { ConfirmSheet, pageHeading } from './settings/confirm-sheet.tsx';
import * as settings from './settings/settings.css.ts';
import { type Side, sameFields, Versions, whichViewing } from './versions.tsx';

const kinds = {
  add: m.change_add,
  match: m.change_add,
  log: m.change_log,
  want: m.change_want,
  edit: m.change_edit,
  delete: m.change_delete,
  answer: m.change_answer,
  undo: m.change_undo,
};

/** All that has not reached the library, in the order it was done, and what can be done about it. */
export function WaitingScreen() {
  const queue = useQueue();
  const client = useQueryClient();
  const isOnline = useIsOnline();
  const form = useLogForm('log');
  const { failure, isPending, attempt } = useAttempt();
  // What went wrong is said for as long as the same changes wait, and no longer.
  const [failedWith, setFailedWith] = useState<readonly Change[]>();
  const canSend = isOnline && sendable(queue).length > 0;

  function send() {
    attempt(async () => {
      await flush(client);
      const left = shownNow();
      if (sendable(left).length > 0) {
        setFailedWith(left);
        throw new RequestFailed({ message: m.failure_unreachable() });
      }
      // The button goes, and would take the focus with it.
      pageHeading()?.focus({ preventScroll: true });
    });
  }

  return (
    <div className={settings.screen}>
      {queue.length === 0 ? (
        <p>{m.waiting_none()}</p>
      ) : (
        <>
          <p>{m.waiting_intro()}</p>
          <Rows>
            {queue.map((change) => (
              <WaitingRow
                key={change.id}
                change={change}
                queue={queue}
                onCorrect={() => {
                  const { titleId } = change.about;
                  form.open({ mode: 'edit', titleId, viewingId: change.id });
                }}
              />
            ))}
          </Rows>
        </>
      )}
      {(canSend || isPending) && (
        <div className={settings.actions}>
          <Button pending={isPending} onClick={send}>
            {m.waiting_send()}
          </Button>
        </div>
      )}
      <p role="status" className={settings.status}>
        {isPending && m.waiting_sending()}
      </p>
      <p role="alert" className={settings.failure}>
        {failedWith === queue && failure?.message}
      </p>
      {form.failure}
      {form.Form && <form.Form {...form.props} />}
    </div>
  );
}

function wordsOf(change: Change, queue: readonly Change[]): string {
  const state = stateOf(change);
  const { refusal, triedAt } = change;
  if (state === 'unknown') return m.waiting_state_unknown();
  if (state === 'expired') return m.waiting_state_expired();
  if (refusal) return refusal.code === 'conflict' ? m.conflict_choose() : wordsFor(refusal);
  if (!sendable(queue).includes(change)) return m.waiting_state_behind();
  return triedAt === null ? m.waiting_state() : m.waiting_state_tried();
}

function WaitingRow({
  change,
  queue,
  onCorrect,
}: {
  change: Change;
  queue: readonly Change[];
  onCorrect: () => void;
}) {
  const client = useQueryClient();
  const { id, about, kind, refusal } = change;
  const { failure, isPending, attempt } = useAttempt();
  const name = about.name || m.waiting_unnamed();
  const what = kinds[kind]?.() ?? m.waiting_unnamed();
  const state = stateOf(change);
  const isOther = refusal?.code === 'other_library';
  const isConflict = refusal?.code === 'conflict' || refusal?.code === 'already_logged';
  const isAgain = !isOther && (state === 'expired' || (refusal !== null && !refusal.title));

  const canCorrect =
    kind === 'log' &&
    !isOther &&
    (state === 'refused' || (state === 'waiting' && !isUnderWay(change)));

  const describedBy = `name-${id} what-${id}`;
  // One that is being added has the page of the change that adds it.
  const hasPage = about.titleId !== '' && !isOther && state !== 'unknown';

  /** What is done may take the row away, and the focus with it. */
  const act = (work: () => Promise<unknown>) =>
    attempt(async () => {
      await work();
      pageHeading()?.focus({ preventScroll: true });
    });

  return (
    <Row
      name={name}
      headingLevel={2}
      isTitle
      headingId={`name-${id}`}
      to={hasPage ? `/titles/${about.titleId}` : undefined}
      action={
        !isConflict && (
          <div className={settings.actions}>
            {refusal?.title && (
              <Button
                kind="quiet"
                describedBy={describedBy}
                pending={isPending}
                onClick={() =>
                  act(async () => refusal.title && (await takeExisting(client, id, refusal.title)))
                }
              >
                {m.use_that_one()}
              </Button>
            )}
            {refusal?.title && refusal.code === 'title_exists' && (
              <Button
                kind="quiet"
                describedBy={describedBy}
                pending={isPending}
                onClick={() => act(() => correct(client, id, asDifferent))}
              >
                {m.it_is_different()}
              </Button>
            )}
            {canCorrect && (
              <Button kind="quiet" onClick={onCorrect}>
                <span aria-hidden="true">{m.change_correct()}</span>
                <span className={visuallyHidden}>{m.change_correct_label({ name })}</span>
              </Button>
            )}
            {isAgain && (
              <Button
                kind="quiet"
                describedBy={describedBy}
                pending={isPending}
                onClick={() => act(() => correct(client, id, (each) => each))}
              >
                {m.change_again()}
              </Button>
            )}
            <Remove change={change} queue={queue} label={{ what, name }} />
          </div>
        )
      }
    >
      <Detail id={`what-${id}`}>{what}</Detail>
      <Detail>{wordsOf(change, queue)}</Detail>
      {isConflict && (
        <Conflict change={change} act={act} isPending={isPending} describedBy={describedBy} />
      )}
      <p role="alert" className={settings.failure}>
        {failure?.message}
      </p>
    </Row>
  );
}

const asDifferent = (change: Change) =>
  ({ ...change, body: { ...change.body, isDifferent: true } }) as Change;

function Remove({
  change,
  queue,
  label,
}: {
  change: Change;
  queue: readonly Change[];
  label: { what: string; name: string };
}) {
  const client = useQueryClient();
  const sheetName = `remove ${change.id}`;
  const sheet = useSheet(sheetName);
  const others = queue.length - without(queue, change.id).length - 1;
  const isUndone = isUnderWay(change) && change.kind !== 'undo';

  return (
    <>
      <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
        <span aria-hidden="true">{m.change_remove()}</span>
        <span className={visuallyHidden}>{m.change_remove_label(label)}</span>
      </Button>
      <ConfirmSheet
        name={sheetName}
        title={m.change_remove_title()}
        action={m.change_remove()}
        pending={m.waiting_sending()}
        onConfirm={async () => {
          const answer = await undo(client, change.id);
          if (answer.state === 'refused') throw changeRefused(answer.error);
        }}
      >
        <p>
          {isUndone
            ? m.change_remove_tried()
            : stateOf(change) === 'expired'
              ? m.change_remove_expired()
              : m.change_remove_what()}
        </p>
        {others > 0 && <p>{m.change_remove_more({ count: others })}</p>}
      </ConfirmSheet>
    </>
  );
}

/** What was said here, as one side of a choice. Null for a viewing that was to be deleted. */
function mineOf(change: Change): Side | null {
  if (change.kind === 'edit') return saidOf(change.body);
  if (change.kind === 'want') return { status: 'want' };
  if (change.kind !== 'log') return null;
  const { rating, reaction, completed } = change.body.viewings[0] ?? {};
  return {
    ...(rating != null && { rating }),
    ...(reaction != null && { reaction }),
    ...(completed !== undefined && { completed }),
  };
}

function Conflict({
  change,
  act,
  isPending,
  describedBy,
}: {
  change: Change;
  act: (work: () => Promise<unknown>) => void;
  isPending: boolean;
  /** What says which change the buttons are for. */
  describedBy: string;
}) {
  const client = useQueryClient();
  const isOnline = useIsOnline();
  const { id, about, kind, body, refusal } = change;
  const query = useQuery(titleQuery(about.titleId));
  const mine = mineOf(change);
  const viewingId =
    refusal?.viewingId ?? (kind === 'edit' || kind === 'delete' ? body.viewingId : undefined);
  const viewing = query.data?.viewings.find((each) => each.id === viewingId);
  const stub = query.data?.stub;
  // Only what was asked for since says how it is now.
  const isFresh = isOnline && query.isSuccess && !query.isFetching;
  const theirs: Side | null =
    kind === 'want'
      ? stub
        ? { status: stub.status }
        : null
      : viewing
        ? mine
          ? sameFields(mine, viewing)
          : viewing
        : null;

  /** Said again, to what is on screen now. If that has changed too, this is asked again. */
  function keepMine() {
    if (!stub) return;
    const seen = { id: stub.id, version: stub.version };
    act(() =>
      correct(client, id, (each) => {
        if (each.kind === 'want') {
          return { ...each, body: { stubs: each.body.stubs.map((item) => ({ ...item, seen })) } };
        }
        if (each.kind !== 'log') return { ...each, body: { ...each.body, seen } } as Change;
        const said = { viewingId, seen, ...mineOf(each) };
        return { ...each, kind: 'edit', body: said } as Change;
      }),
    );
  }

  if (query.isError && isOnline && !query.isFetching) {
    return (
      <>
        <Detail>{query.error.message}</Detail>
        <div className={settings.actions}>
          <Button kind="quiet" describedBy={describedBy} onClick={() => query.refetch()}>
            {m.try_again()}
          </Button>
        </div>
      </>
    );
  }
  if (!isFresh) return <Detail>{isOnline ? m.loading() : m.conflict_offline()}</Detail>;
  return (
    <>
      {viewing && <Detail>{m.conflict_viewing({ which: whichViewing(viewing) })}</Detail>}
      <Versions mine={mine} theirs={theirs} />
      <div className={settings.actions}>
        {theirs && (
          <Button kind="quiet" describedBy={describedBy} pending={isPending} onClick={keepMine}>
            {kind === 'delete' ? m.delete_anyway() : m.keep_mine()}
          </Button>
        )}
        <Button
          kind="quiet"
          describedBy={describedBy}
          pending={isPending}
          onClick={() => act(() => undo(client, id))}
        >
          {kind === 'delete' && theirs ? m.keep_viewing() : m.keep_library()}
        </Button>
      </div>
    </>
  );
}
