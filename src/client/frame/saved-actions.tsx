import { useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import { refusalOf, useWrite } from '../server/write.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import * as styles from './saved.css.ts';

export type UndoState = 'none' | 'undoing' | 'undone';

/** What can be done about what was saved: take it back, or put the message away. */
export function SavedActions({
  writeIds,
  onUndo,
  onClose,
}: {
  writeIds: readonly string[];
  onUndo: (state: UndoState) => void;
  onClose: () => void;
}) {
  // What is still to be undone, so that a second try does not repeat what was done.
  const [left, setLeft] = useState(writeIds);
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();
  const close = useRef<HTMLDivElement>(null);

  function undo() {
    attempt(async () => {
      onUndo('undoing');
      let rest = left;
      for (const writeId of left) {
        const json = { writeId };
        const answer = await write(json, (header) => api.changes.undo.$post({ json, header }));
        if (!answer.ok) {
          onUndo('none');
          throw refusalOf(answer.error);
        }
        rest = rest.slice(1);
        setLeft(rest);
      }
      // The button is about to go, and focus with it.
      if (close.current?.parentElement?.contains(document.activeElement)) {
        close.current.querySelector('button')?.focus();
      }
      onUndo('undone');
    });
  }

  return (
    <>
      <div className={styles.actions}>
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
