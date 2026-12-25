import { createContext, use, useEffect, useEffectEvent, useState } from 'react';
import { m } from '../paraglide/messages.js';
import * as styles from './saved.css.ts';
import type { UndoState } from './saved-actions.tsx';
import { useFetched } from './use-fetched.ts';

export type Saved = {
  /** What was done, already translated, such as "Viewing logged.". */
  message: string;
  /** The writes that Undo takes back, newest first. With none, there is no Undo. */
  writeIds: readonly string[];
};

const loadActions = () => import('./saved-actions.tsx');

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
  const [undo, setUndo] = useState<UndoState>('none');
  const [isPointed, setIsPointed] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  // Fetched when there is first something to take back, so that the first load is not.
  const actions = useFetched(true, loadActions).value;
  const isHeld = isPointed || isFocused || undo === 'undoing';

  const goAway = useEffectEvent(onDone);
  useEffect(() => {
    if (isHeld) return;
    const timer = setTimeout(() => goAway(), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [isHeld]);

  const said = undo === 'undoing' ? m.undoing() : undo === 'undone' ? m.undone() : saved.message;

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
      <p role="status" className={styles.words}>
        {said}
      </p>
      {actions && (
        <actions.SavedActions writeIds={saved.writeIds} onUndo={setUndo} onClose={onDone} />
      )}
    </section>
  );
}
