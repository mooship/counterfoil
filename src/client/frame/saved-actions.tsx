import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import { refusalOf, useWrite } from '../server/write.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { pageHeading } from './focus-heading.ts';
import { keepClearOfStrip } from './keep-clear.ts';
import { type Saved, SHOWN_FOR } from './page-context.ts';
import * as styles from './saved.css.ts';

/** Whether the message that this stands in is under the pointer or the focus. */
function useHeld() {
  const ref = useRef<HTMLDivElement>(null);
  const [isPointed, setIsPointed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  /** Where the focus last was outside the message, and in which page. */
  const lastOutside = useRef<HTMLElement>(null);
  const lastPane = useRef<Element>(null);

  // At once: the buttons can have the focus as soon as they are drawn, and what had it before
  // would then never be noted.
  useLayoutEffect(() => {
    const message = ref.current?.parentElement;
    if (!message) return;
    const listening = new AbortController();
    const listen = (type: string, heard: (event: Event) => void) =>
      message.addEventListener(type, heard, { signal: listening.signal });
    // It may have arrived under a pointer or a focus that was there already.
    setIsPointed(message.matches(':hover'));
    listen('pointerenter', () => setIsPointed(true));
    listen('pointerleave', () => setIsPointed(false));
    // Not only where it came from: from the end of the page it comes round by way of nothing.
    const note = (target: Element | null) => {
      if (!(target instanceof HTMLElement) || target === document.body) return;
      if (message.contains(target)) return;
      lastOutside.current = target;
      lastPane.current = target.closest('[data-page]') ?? lastPane.current;
    };
    note(document.activeElement);
    document.addEventListener('focusin', (event) => note(event.target as Element), {
      signal: listening.signal,
    });
    listen('focusin', () => setIsFocused(true));
    listen('focusout', (event) => {
      const next = (event as FocusEvent).relatedTarget as Node | null;
      if (!message.contains(next)) setIsFocused(false);
    });
    return () => listening.abort();
  }, []);

  /** The message is about to go. Focus in it goes back, or would fall to the top of the page. */
  function giveBack() {
    if (!ref.current?.parentElement?.contains(document.activeElement)) return;
    const last = lastOutside.current;
    const next = last?.checkVisibility() ? last : pageHeading(lastPane.current);
    // The message lies over the page, which is to stay where it was.
    next?.focus({ preventScroll: true });
  }

  return { isHeld: isPointed || isFocused, ref, giveBack };
}

/** What can be done about what was saved: take it back, or put the message away. */
export function SavedActions({
  saved: { message, writeIds, onUndone },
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
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const close = useRef<HTMLDivElement>(null);
  const { isHeld, ref, giveBack } = useHeld();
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
      for (const writeId of left) {
        const json = { writeId };
        const answer = await write(
          json,
          (header) => api.changes.undo.$post({ json, header }),
          undefined,
          { removes: true },
        );
        if (!answer.ok) {
          onSaid(message);
          throw refusalOf(answer.error);
        }
        rest = rest.slice(1);
        setLeft(rest);
      }
      // The button is about to go, and focus with it.
      if (close.current?.parentElement?.contains(document.activeElement)) {
        close.current.querySelector('button')?.focus();
      }
      onSaid(m.undone());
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
          <Button
            kind="quiet"
            onClick={() => {
              giveBack();
              onClose();
            }}
          >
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
