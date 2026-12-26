import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { undo as takeBack } from '../offline/send.ts';
import { changeRefused } from '../offline/words.ts';
import { m } from '../paraglide/messages.js';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { keepClearOfStrip } from './keep-clear.ts';
import { type Saved, SHOWN_FOR } from './page-context.ts';
import * as styles from './saved.css.ts';

/** Whether the message that this stands in is under the pointer or the focus. */
function useHeld() {
  const ref = useRef<HTMLDivElement>(null);
  const [isPointed, setIsPointed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    const message = ref.current?.parentElement;
    if (!message) return;
    const listening = new AbortController();
    const listen = (type: string, heard: (event: Event) => void) =>
      message.addEventListener(type, heard, { signal: listening.signal });
    // It may have arrived under a pointer or a focus that was there already.
    setIsPointed(message.matches(':hover'));
    listen('pointerenter', () => setIsPointed(true));
    listen('pointerleave', () => setIsPointed(false));
    listen('focusin', () => setIsFocused(true));
    listen('focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget as Node | null;
      if (!message.contains(next)) setIsFocused(false);
    });
    return () => listening.abort();
  }, []);

  return { isHeld: isPointed || isFocused, ref };
}

/** What can be done about what was saved: take it back, or put the message away. */
export function SavedActions({
  saved: { message, writeIds, about, onUndone },
  onSaid,
  onClose,
}: {
  saved: Saved;
  /** What the status is to say instead. */
  onSaid: (words: string) => void;
  onClose: () => void;
}) {
  // What is still to be undone, so that a second try does not repeat what was done.
  const [left, setLeft] = useState(writeIds);
  const client = useQueryClient();
  const { failure, isPending, attempt } = useAttempt();
  const close = useRef<HTMLDivElement>(null);
  const { isHeld, ref } = useHeld();
  const isKept = isHeld || isPending;
  // Here, as there is nothing to keep clear of until something is said.
  useEffect(() => keepClearOfStrip(close.current?.closest('[role="region"]')), []);

  const goAway = useEffectEvent(onClose);
  useEffect(() => {
    if (isKept) return;
    const timer = setTimeout(() => goAway(), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [isKept]);

  function undo() {
    attempt(async () => {
      onSaid(m.undoing());
      let rest = left;
      let isWaiting = false;
      for (const writeId of left) {
        const answer = await takeBack(client, writeId, about);
        if (answer.state === 'refused') {
          onSaid(message);
          throw changeRefused(answer.error);
        }
        if (answer.state === 'waiting') isWaiting = true;
        rest = rest.slice(1);
        setLeft(rest);
      }
      // The button is about to go, and focus with it.
      if (close.current?.parentElement?.contains(document.activeElement)) {
        close.current.querySelector('button')?.focus();
      }
      onSaid(isWaiting ? m.undo_waiting() : m.undone());
      onUndone?.();
    });
  }

  return (
    <>
      <div ref={ref} className={styles.actions}>
        {left.length > 0 && (
          <Button kind="quiet" pending={isPending} onClick={undo}>
            {m.undo()}
          </Button>
        )}
        <div ref={close}>
          <Button kind="quiet" onClick={onClose}>
            {m.close()}
          </Button>
        </div>
      </div>
      <p role="alert" className={styles.failure}>
        {failure?.message}
      </p>
    </>
  );
}
