import { useState } from 'react';
import { m } from '../paraglide/messages.js';
import type { Saved } from './page-context.ts';
import * as styles from './saved.css.ts';
import { useFetched } from './use-fetched.ts';

export { type Saved, SavedContext, SHOWN_FOR, useSaved } from './page-context.ts';

/** Fetched at the first save, or with the form that saves, so that the first load is not. */
const loadActions = () => import('./saved-actions.tsx');

/**
 * The place where a save is said. Its status is always in the page, as one that arrives with
 * its words is often not announced, and nothing in it takes the focus.
 */
export function SavedMessage({
  saved,
  onDone,
}: {
  /** Numbered, so that one that says the same as the last starts again. */
  saved: (Saved & { number: number }) | null;
  onDone: () => void;
}) {
  const [other, setOther] = useState<{ number: number; words: string }>();
  const actions = useFetched(saved !== null, loadActions).value;

  return (
    <div
      className={saved ? styles.place : styles.empty}
      {...(saved && { role: 'region', 'aria-label': m.saved_label() })}
    >
      <div className={saved ? styles.message : undefined}>
        <p role="status" data-saved className={styles.words}>
          {other && other.number === saved?.number ? other.words : saved?.message}
        </p>
        {saved && actions && (
          <actions.SavedActions
            key={saved.number}
            saved={saved}
            onSaid={(words) => setOther({ number: saved.number, words })}
            onClose={onDone}
          />
        )}
      </div>
    </div>
  );
}
