import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { explain, type Failure } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import * as styles from './settings.css.ts';

/** Asks before something that cannot be undone. `name` is the sheet's own in the history. */
export function ConfirmSheet({
  name,
  title,
  children,
  action,
  pending,
  onConfirm,
}: {
  name: string;
  title: string;
  /** What will happen. */
  children: ReactNode;
  action: string;
  /** Said while it waits. */
  pending: string;
  /**
   * Does it. The sheet stays, and says why, if this fails. `sent` is to be called when what
   * changes something is on its way: a failure from then on is said on the screen too, as the
   * sheet may have been closed by the time it is known.
   */
  onConfirm: (sent: () => void) => Promise<void>;
}) {
  const sheet = useSheet(name);
  const { failure, isPending, attempt, clear } = useAttempt();
  const isDone = useRef(false);
  /** Of what was sent, until it is done. */
  const [sentFailure, setSentFailure] = useState<Failure>();

  // What failed is said until the sheet is opened again. Set while rendering, as React has it
  // for state that goes by a change.
  const [wasOpen, setWasOpen] = useState(sheet.open);
  if (wasOpen !== sheet.open) {
    setWasOpen(sheet.open);
    if (sheet.open) clear();
  }

  // Closed without doing it the next time, focus goes back to the button.
  useEffect(() => {
    if (sheet.open) isDone.current = false;
  }, [sheet.open]);

  function confirm() {
    attempt(async () => {
      let isSent = false;
      try {
        await onConfirm(() => {
          isSent = true;
        });
      } catch (error) {
        if (isSent) setSentFailure(explain(error));
        throw error;
      }
      setSentFailure(undefined);
      isDone.current = true;
      sheet.onOpenChange(false);
    });
  }

  return (
    <>
      <Sheet
        {...sheet}
        title={title}
        closeLabel={m.close()}
        // The row that this is about is about to go, with the button that opened it.
        returnFocus={() => (isDone.current ? pageHeading() : null)}
      >
        <div className={styles.words}>{children}</div>
        <div className={styles.answer}>
          <p role="status" className={styles.status}>
            {isPending && pending}
          </p>
          <p role="alert" className={styles.failure}>
            {failure?.message}
          </p>
          <Button kind="danger" pending={isPending} onClick={confirm}>
            {action}
          </Button>
        </div>
      </Sheet>
      {!sheet.open && sentFailure && (
        <p role="alert" className={styles.failure}>
          {sentFailure.message}
        </p>
      )}
    </>
  );
}

/** The one of the page that is shown, as the tabs that are kept have theirs too. */
export function pageHeading(): HTMLElement | null {
  const headings = document.querySelectorAll<HTMLElement>('[data-page] > h1');
  return [...headings].find((heading) => heading.checkVisibility()) ?? null;
}
