import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../components/button.tsx';
import { Detail, Row, Rows } from '../components/rows.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { type Change, isUnderWay, stateOf } from '../offline/change.ts';
import { saidOf } from '../offline/pending.ts';
import { queueNow, useQueue } from '../offline/queue.ts';
import { reliesOn, without } from '../offline/queue-order.ts';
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
import { type Side, sameFields, Versions } from './versions.tsx';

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

const isWaiting = (change: Change) => stateOf(change) === 'waiting';

/** All that has not reached the library, in the order it was done, and what can be done about it. */
export function WaitingScreen() {
  const queue = useQueue();
  const client = useQueryClient();
  const isOnline = useIsOnline();
  const form = useLogForm('log');
  const { failure, isPending, attempt } = useAttempt();

  function send() {
    attempt(async () => {
      await flush(client);
      if (queueNow().some(isWaiting)) {
        throw new RequestFailed({ message: m.failure_unreachable() });
      }
    });
  }

  return (
    <div className={settings.screen}>
      {queue.length === 0 ? (
        <p role="status">{m.waiting_none()}</p>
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
      {isOnline && queue.some(isWaiting) && (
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
        {failure?.message}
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
  if (queue.some((other) => !isWaiting(other) && reliesOn(change, other.id))) {
    return m.waiting_state_behind();
  }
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
    !isConflict &&
    (state === 'refused' || (state === 'waiting' && !isUnderWay(change)));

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
      action={
        <div className={settings.actions}>
          {canCorrect && (
            <Button kind="quiet" onClick={onCorrect}>
              <span aria-hidden="true">{m.change_correct()}</span>
              <span className={visuallyHidden}>{m.change_correct_label({ name })}</span>
            </Button>
          )}
          {isAgain && !isConflict && (
            <Button
              kind="quiet"
              pending={isPending}
              onClick={() => act(() => correct(client, id, (each) => each))}
            >
              {m.change_again()}
            </Button>
          )}
          {!isConflict && <Remove change={change} queue={queue} label={{ what, name }} />}
        </div>
      }
    >
      <Detail>{what}</Detail>
      <Detail>{wordsOf(change, queue)}</Detail>
      {isConflict && <Conflict change={change} act={act} isPending={isPending} />}
      {refusal?.title && (
        <div className={settings.actions}>
          <Button
            kind="quiet"
            pending={isPending}
            onClick={() =>
              act(async () => refusal.title && (await takeExisting(client, id, refusal.title)))
            }
          >
            {m.use_that_one()}
          </Button>
          {refusal.code === 'title_exists' && (
            <Button
              kind="quiet"
              pending={isPending}
              onClick={() => act(() => correct(client, id, asDifferent))}
            >
              {m.it_is_different()}
            </Button>
          )}
        </div>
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
}: {
  change: Change;
  act: (work: () => Promise<unknown>) => void;
  isPending: boolean;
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
          <Button kind="quiet" onClick={() => query.refetch()}>
            {m.try_again()}
          </Button>
        </div>
      </>
    );
  }
  if (!isFresh) return <Detail>{isOnline ? m.loading() : m.conflict_offline()}</Detail>;
  return (
    <>
      <Versions mine={mine} theirs={theirs} />
      <div className={settings.actions}>
        {theirs && (
          <Button kind="quiet" pending={isPending} onClick={keepMine}>
            {m.keep_mine()}
          </Button>
        )}
        <Button kind="quiet" pending={isPending} onClick={() => act(() => undo(client, id))}>
          {m.keep_library()}
        </Button>
      </div>
    </>
  );
}
