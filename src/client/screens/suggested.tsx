import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useId, useRef, useState } from 'react';
import { MAX_REASON_LENGTH } from '#domain/bounds.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Button } from '../components/button.tsx';
import { Sheet } from '../components/sheet.tsx';
import { BlankStub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import { TextField } from '../components/text-field.tsx';
import { useSaved } from '../frame/page-context.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { changeOf } from '../offline/make-change.ts';
import { useQueue } from '../offline/queue.ts';
import { stubIn, submit } from '../offline/send.ts';
import { m } from '../paraglide/messages.js';
import { itemsOf } from '../server/queries.ts';
import { messageFor } from '../server/refusals.ts';
import type { Suggested as Item } from '../server/up-next-queries.ts';
import { useTitleLink } from './listed-ticket.tsx';
import { detailsOf } from './stub-face.ts';
import * as styles from './up-next.css.ts';
import { type List, Part } from './up-next-part.tsx';

type Answer = { outcome: 'accepted' } | { outcome: 'dismissed'; reason?: string };

const refusals: Record<string, (of: { name: string }) => string> = {
  already_resolved: m.suggestion_gone,
  suggestion_not_found: m.suggestion_missing,
};

/** Names the title, as the alert may be far from the card that it is about. */
const wordsFor = (error: { code: string; message: string }, name: string) =>
  refusals[error.code]?.({ name }) ?? m.suggestion_failed({ name, reason: messageFor(error) });

/** A map with one entry set, or taken out. */
function withEntry<Value>(map: ReadonlyMap<string, Value>, key: string, value?: Value) {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

function Card({ item, nameId }: { item: Item; nameId: string }) {
  const { title, suggestion } = item;
  const { isOpen: _, ...linkTo } = useTitleLink(title.id);

  return (
    <>
      <StubRow
        name={title.name}
        details={detailsOf(title)}
        colour={stubColourFor(title.id)}
        headingLevel={3}
        isNarrow
        nameId={nameId}
        link={(cover) => <Link {...linkTo} {...cover} />}
      />
      <div className={styles.why}>
        <p className={styles.label}>{m.suggested_why()}</p>
        <p>{suggestion.reason}</p>
      </div>
    </>
  );
}

/**
 * What the assistant proposed, each with an answer to give. A card leaves as soon as it is
 * answered, and is kept, hidden, until the library has been read again.
 */
export function Suggested({ list }: { list: List<Item> }) {
  const items = itemsOf(list.data, ({ suggestion }) => suggestion.id);
  const names = useId();
  const nameOf = ({ suggestion }: Item) => `${names}${suggestion.id}`;
  const form = useRef<HTMLFormElement>(null);
  const client = useQueryClient();
  /** Answered, though the server has not been told yet. */
  const waiting = useQueue().flatMap((each) =>
    each.kind === 'answer' ? each.body.suggestions.map(({ suggestionId }) => suggestionId) : [],
  );
  const say = useSaved();
  /** Being sent, or saved when the list was as old as this. */
  const [gone, setGone] = useState<ReadonlyMap<string, 'sending' | number>>(new Map());
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());
  const sheet = useSheet('not-for-me');
  const [asked, setAsked] = useState<{ item: Item; card: Element } | null>(null);
  const [reason, setReason] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  /** Where focus goes when the sheet closes on an answer. */
  const onward = useRef<HTMLElement | null>(null);

  const isHidden = ({ suggestion }: Item) => {
    const at = gone.get(suggestion.id);
    return at === 'sending' || at === list.dataUpdatedAt || waiting.includes(suggestion.id);
  };
  const isEmpty = !list.hasNextPage && items.every(isHidden);
  /** Of one that has since left the list, and so has no card to say it on. */
  const orphaned = [...failures].find(
    ([id]) => !items.some(({ suggestion }) => suggestion.id === id),
  );

  /** The next suggestion, or the heading when there is none. */
  function nextFrom(card: Element): HTMLElement | null {
    let next = card.nextElementSibling;
    while (next instanceof HTMLElement && next.hidden) next = next.nextElementSibling;
    return next?.querySelector('a') ?? heading.current;
  }

  async function answer({ title, suggestion: { id } }: Item, given: Answer) {
    const seen = list.dataUpdatedAt;
    setGone((map) => withEntry(map, id, 'sending'));
    setFailures((map) => withEntry(map, id));
    const { name, kind, year, endYear } = title;
    const about = { titleId: title.id, name, kind, year, endYear };
    const change = changeOf('answer', about, { suggestions: [{ suggestionId: id, ...given }] });
    const result = await submit(client, [change]);
    if (result.state === 'refused') {
      setGone((map) => withEntry(map, id));
      setFailures((map) => withEntry(map, id, wordsFor(result.error, name)));
      return;
    }
    if (result.state === 'waiting') {
      // Hidden for as long as it waits, by the queue.
      setGone((map) => withEntry(map, id));
      say({ message: m.waiting_answered({ name }), writeIds: [change.id], about });
      return;
    }
    setGone((map) => withEntry(map, id, seen));
    const [reply] = result.replies;
    const isKept = reply && (stubIn(reply)?.status ?? 'want') !== 'want';
    const message =
      given.outcome === 'dismissed'
        ? m.suggestion_dismissed({ name })
        : isKept
          ? m.suggestion_kept({ name })
          : m.suggestion_added({ name });
    say({ message, writeIds: reply?.writeId ? [reply.writeId] : [], about });
  }

  function add(item: Item, button: Element) {
    const card = button.closest('li');
    if (card) nextFrom(card)?.focus();
    answer(item, { outcome: 'accepted' });
  }

  function ask(item: Item, button: Element) {
    const card = button.closest('li');
    if (!card) return;
    onward.current = null;
    // What was typed is still there for another try.
    if (asked?.item.suggestion.id !== item.suggestion.id) setReason('');
    setAsked({ item, card });
    sheet.onOpenChange(true);
  }

  function dismiss(typed: string) {
    if (!asked) return;
    onward.current = nextFrom(asked.card);
    sheet.onOpenChange(false);
    const words = typed.trim();
    answer(asked.item, { outcome: 'dismissed', ...(words && { reason: words }) });
  }

  function save(event: FormEvent) {
    event.preventDefault();
    dismiss(reason);
  }

  return (
    <Part
      heading={m.suggested_heading()}
      headingRef={heading}
      list={list}
      more={m.load_more_suggestions()}
      done={m.load_done_suggestions()}
    >
      {orphaned && (
        <p role="alert" className={styles.failure}>
          {orphaned[1]}
        </p>
      )}
      <ul className={styles.cards} hidden={items.every(isHidden)}>
        {items.map((item) => (
          <li key={item.suggestion.id} className={styles.card} hidden={isHidden(item)}>
            <Card item={item} nameId={nameOf(item)} />
            <div className={styles.foot}>
              <div className={styles.actions}>
                <Button
                  kind="quiet"
                  describedBy={nameOf(item)}
                  onClick={(event) => add(item, event.currentTarget)}
                >
                  {m.add_to_up_next()}
                </Button>
                <Button
                  kind="quiet"
                  describedBy={nameOf(item)}
                  onClick={(event) => ask(item, event.currentTarget)}
                >
                  {m.suggestion_dismiss()}
                </Button>
              </div>
              {failures.has(item.suggestion.id) && (
                <p role="alert" className={styles.failure}>
                  {failures.get(item.suggestion.id)}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {isEmpty && (
        <div className={styles.blank}>
          <BlankStub>
            <p>{m.suggested_none()}</p>
          </BlankStub>
        </div>
      )}
      <Sheet
        open={sheet.open && asked !== null}
        onOpenChange={sheet.onOpenChange}
        title={m.dismiss_title({ name: asked?.item.title.name ?? '' })}
        closeLabel={m.close()}
        returnFocus={() => onward.current}
        initialFocus={() => form.current?.querySelector('input') ?? null}
      >
        <form ref={form} className={styles.form} onSubmit={save}>
          <TextField
            label={m.dismiss_reason()}
            description={m.dismiss_reason_description()}
            name="reason"
            autoComplete="off"
            maxLength={MAX_REASON_LENGTH}
            value={reason}
            onValueChange={setReason}
          />
          <div className={styles.answers}>
            <Button kind="quiet" onClick={() => dismiss('')}>
              {m.dismiss_skip()}
            </Button>
            <Button type="submit">{m.dismiss_save()}</Button>
          </div>
        </form>
      </Sheet>
    </Part>
  );
}
