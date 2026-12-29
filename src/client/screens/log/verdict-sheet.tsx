import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSaved } from '../../frame/page-context.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import { type TitleEntry, titleQuery } from '../../server/queries.ts';
import { isUndecided, refreshLibrary, useWrite } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Ticket } from './fields.tsx';
import { Foot, firstField, Unsaved } from './foot.tsx';
import * as styles from './log.css.ts';
import { refused } from './save.ts';
import { useGuard } from './use-guard.ts';
import { blank, libraryTitle, typedOver, type Values, verdictChanges } from './values.ts';
import { VerdictFields } from './verdict-fields.tsx';

type Stub = NonNullable<TitleEntry['stub']>;

const valuesOfStub = ({ rating, reasons, reaction }: Stub): Values => ({
  ...blank,
  rating,
  reasons,
  reaction: reaction ?? '',
});

/** The owner's verdict on a title as a whole, to give and to change. */
export function VerdictSheet({
  sheet,
  entry,
  returnFocus,
}: {
  sheet: { open: boolean; onOpenChange: (open: boolean) => void };
  entry: TitleEntry & { stub: Stub };
  returnFocus?: (() => HTMLElement | null) | undefined;
}) {
  const [initial, setInitial] = useState(() => valuesOfStub(entry.stub));
  const [values, setValues] = useState(initial);
  const [seen, setSeen] = useState({ id: entry.stub.id, version: entry.stub.version });
  const [first] = useState(() => libraryTitle(entry));
  const body = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement>(null);
  /** Sent and not answered, so that the server may or may not have it. */
  const isUnanswered = useRef(false);
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();
  const titleId = entry.title.id;
  const { name } = entry.title;

  const isDirty = JSON.stringify(values) !== JSON.stringify(initial);
  const guard = useGuard(sheet, isDirty, () => {
    if (isPending || !isUnanswered.current) return;
    say({ message: m.maybe_verdict({ name }), writeIds: [] });
    void refreshLibrary(client);
  });

  /** After a change elsewhere: what is there now, under what was typed here. */
  async function reread() {
    const fresh = await client.fetchQuery({ ...titleQuery(titleId), staleTime: 0 });
    if (!fresh.stub) return;
    setSeen({ id: fresh.stub.id, version: fresh.stub.version });
    const next = valuesOfStub(fresh.stub);
    setValues((typed) => typedOver(initial, typed, next));
    setInitial(next);
  }

  async function save() {
    const changes = verdictChanges(initial, values);
    if (Object.keys(changes).length === 0) return guard.leave();
    const json = { stubs: [{ titleId, seen, ...changes }] };
    const answer = await write(json, (header) => api.stubs.$patch({ json, header }));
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
      onOpenChange={guard.onOpenChange}
      title={m.verdict_heading()}
      closeLabel={m.close()}
      initialFocus={() => firstField(body.current)}
      {...(returnFocus && { returnFocus })}
    >
      <form
        className={styles.form}
        onSubmit={submit}
        onFocus={({ target }) => {
          if (body.current?.contains(target)) lastFocus.current = target;
        }}
        noValidate
      >
        <div ref={body} className={styles.fields}>
          {first.source !== 'hand' && <Ticket title={first} />}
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
    </Sheet>
  );
}
