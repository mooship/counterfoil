import { createContext, use, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import { refusalOf, useWrite } from '../server/write.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import * as styles from './saved.css.ts';

export type Saved = {
  /** What was done, already translated, such as "Viewing logged.". */
  message: string;
  /** The writes that Undo takes back, newest first. With none, there is no Undo. */
  writeIds: readonly string[];
};

/** Long enough to be read, and to get to with a thumb. */
export const SHOWN_FOR = 15_000;

export const SavedContext = createContext<(saved: Saved) => void>(() => {});

/** Says at the foot of the screen what a change from the app did, with a way to take it back. */
export const useSaved = () => use(SavedContext);

/**
 * The place where that is said. It is always in the page, so that what comes into it is
 * announced, and nothing in it takes the focus.
 */
export function SavedMessage({
  saved,
  onDone,
}: {
  /** Numbered, so that one that says the same as the last is said again. */
  saved: (Saved & { number: number }) | null;
  onDone: () => void;
}) {
  return (
    <div className={saved ? styles.place : styles.empty}>
      {saved ? (
        <Shown key={saved.number} saved={saved} onDone={onDone} />
      ) : (
        <p role="status" data-saved />
      )}
    </div>
  );
}

function Shown({ saved, onDone }: { saved: Saved; onDone: () => void }) {
  // What is still to be undone, so that a second try does not repeat what was done.
  const [left, setLeft] = useState(saved.writeIds);
  const [isUndone, setIsUndone] = useState(false);
  const [isPointed, setIsPointed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const close = useRef<HTMLDivElement>(null);
  const isHeld = isPointed || isFocused || isPending;

  const goAway = useEffectEvent(onDone);
  useEffect(() => {
    if (isHeld) return;
    const timer = setTimeout(() => goAway(), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [isHeld]);

  function undo() {
    attempt(async () => {
      let rest = left;
      for (const writeId of left) {
        const json = { writeId };
        const answer = await write(json, (header) => api.changes.undo.$post({ json, header }));
        if (!answer.ok) throw refusalOf(answer.error);
        rest = rest.slice(1);
        setLeft(rest);
      }
      // The button is about to go, and focus with it.
      if (close.current?.parentElement?.contains(document.activeElement)) {
        close.current.querySelector('button')?.focus();
      }
      setIsUndone(true);
    });
  }

  const said = isPending ? m.undoing() : isUndone ? m.undone() : saved.message;

  return (
    <section
      className={styles.message}
      aria-label={m.saved_label()}
      onPointerEnter={() => setIsPointed(true)}
      onPointerLeave={() => setIsPointed(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsFocused(false);
      }}
    >
      <div className={styles.words}>
        <p role="status">{said}</p>
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
      </div>
      <div className={styles.actions}>
        {!isUndone && left.length > 0 && (
          <Button kind="quiet" pending={isPending} onClick={undo}>
            {m.undo()}
          </Button>
        )}
        <div ref={close}>
          <Button kind="quiet" onClick={onDone}>
            {m.close()}
          </Button>
        </div>
      </div>
    </section>
  );
}
