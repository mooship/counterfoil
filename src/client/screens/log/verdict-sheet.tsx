import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSaved } from '../../frame/page-context.ts';
import { m } from '../../paraglide/messages.js';
import { refreshLibrary } from '../../server/after-write.ts';
import { api } from '../../server/api.ts';
import { type TitleEntry, titleQuery } from '../../server/later-queries.ts';
import { isUndecided, useWrite } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Ticket } from './fields.tsx';
import { Foot, firstField, focusArrived, Unsaved } from './foot.tsx';
import * as styles from './log.css.ts';
import { refused } from './save.ts';
import { useGuard } from './use-guard.ts';
import { blank, libraryTitle, typedOver, type Values, verdictChanges } from './values.ts';
import { VerdictFields } from './verdict-fields.tsx';

type Stub = NonNullable<TitleEntry['stub']>;

const seenIn = (stub: Stub | null | undefined) => stub && { id: stub.id, version: stub.version };

const valuesOfStub = ({ rating, reasons, reaction }: Stub): Values => ({
  ...blank,
  rating,
  reasons,
  reaction: reaction ?? '',
});

/** The owner's verdict on a title as a whole, to give and to change. */
export function VerdictSheet({
  sheet,
  titleId,
  entry,
  wait,
  returnFocus,
}: {
  sheet: { open: boolean; onOpenChange: (open: boolean) => void };
  titleId: string;
  entry: TitleEntry | undefined;
  /** Said in place of the form while the title is still to be read. */
  wait: ReactNode;
  returnFocus?: (() => HTMLElement | null) | undefined;
}) {
  // The sheet is one from the wait to the form, so that it rises once.
  const [isRead, setIsRead] = useState(!wait);
  // Nor does it grow or shrink for what comes, having been as high as it may be while it waited.
  const [hasWaited] = useState(!isRead);
  const [initial, setInitial] = useState(() => (entry?.stub ? valuesOfStub(entry.stub) : blank));
  const [values, setValues] = useState(initial);
  const [seen, setSeen] = useState(() => seenIn(entry?.stub));
  const [first, setFirst] = useState(() => (entry ? libraryTitle(entry) : null));
  const wantsFocus = useRef(!isRead);
  const hasTabbed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement>(null);
  /** Sent and not answered, so that the server may or may not have it. */
  const isUnanswered = useRef(false);
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();
  const name = entry?.title.name ?? '';

  if (!isRead && !wait && entry?.stub) {
    const next = valuesOfStub(entry.stub);
    setIsRead(true);
    setInitial(next);
    setValues(next);
    setSeen(seenIn(entry.stub));
    setFirst(libraryTitle(entry));
  }

  function arrived(node: HTMLDivElement | null) {
    body.current = node;
    if (!node || !wantsFocus.current) return;
    wantsFocus.current = false;
    focusArrived(node, hasTabbed.current);
  }

  const isDirty = JSON.stringify(values) !== JSON.stringify(initial);
  const guard = useGuard(sheet, isDirty, () => {
    if (isPending || !isUnanswered.current) return;
    say({ message: m.maybe_verdict({ name }), writeIds: [] });
    void refreshLibrary(client, titleId);
  });

  /** After a change elsewhere: what is there now, under what was typed here. */
  async function reread() {
    const fresh = await client.fetchQuery({ ...titleQuery(titleId), staleTime: 0 });
    if (!fresh.stub) return;
    setSeen(seenIn(fresh.stub));
    const next = valuesOfStub(fresh.stub);
    setValues((typed) => typedOver(initial, typed, next));
    setInitial(next);
  }

  async function save() {
    const changes = verdictChanges(initial, values);
    if (Object.keys(changes).length === 0 || !seen) return guard.leave();
    const json = { stubs: [{ titleId, seen, ...changes }] };
    const answer = await write(json, (header) => api.stubs.$patch({ json, header }), titleId);
    isUnanswered.current = !answer.ok && isUndecided(answer.error);
    if (!answer.ok) {
      if ((answer.error as { code: string }).code === 'conflict') await reread();
      throw refused(answer.error);
    }
    const writeId = answer.value.items[0]?.writeId;
    say({ message: m.said_verdict({ name }), writeIds: writeId ? [writeId] : [] });
    guard.leave();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    attempt(save);
  }

  return (
    <Sheet
      open={guard.open}
      // With nothing to lose yet, it is closed as it is.
      onOpenChange={isRead ? guard.onOpenChange : sheet.onOpenChange}
      title={m.verdict_heading()}
      isTall={hasWaited}
      closeLabel={m.close()}
      {...(isRead
        ? { initialFocus: () => firstField(body.current) }
        : {
            onTab: () => {
              hasTabbed.current = true;
            },
          })}
      {...(returnFocus && { returnFocus })}
    >
      {isRead ? (
        <form
          className={styles.form}
          onSubmit={submit}
          onFocus={({ target }) => {
            if (body.current?.contains(target)) lastFocus.current = target;
          }}
          noValidate
        >
          <div ref={arrived} className={styles.fields}>
            {first && first.source !== 'hand' && <Ticket title={first} />}
            <VerdictFields
              value={values}
              saved={initial}
              onChange={(change) => setValues((now) => ({ ...now, ...change }))}
            />
          </div>
          <Foot isPending={isPending} failure={failure?.message}>
            {guard.isAsking ? (
              <Unsaved
                onKeep={() => {
                  guard.keep();
                  lastFocus.current?.focus();
                }}
                onDiscard={guard.discard}
              />
            ) : (
              <Button type="submit" pending={isPending}>
                {m.save_verdict()}
              </Button>
            )}
          </Foot>
        </form>
      ) : (
        wait
      )}
    </Sheet>
  );
}
