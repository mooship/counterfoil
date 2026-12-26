import { useLayoutEffect, useState } from 'react';
import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { unsentWords } from '../offline/unsent.ts';
import { m } from '../paraglide/messages.js';
import * as styles from './page.css.ts';
import { signIn } from './passkeys.ts';
import { useAttempt } from './use-attempt.ts';

type SignInPageProps = {
  /** Whether it stands in front of a page that the owner was already using. */
  hasEnded?: boolean;
  /** When it has replaced what had focus. */
  takesFocus?: boolean;
  onSignedIn: () => Promise<void>;
  /** Offered where what the owner was using is still held, unseen, behind this page. */
  onClear?: (() => Promise<void>) | undefined;
  /** How many changes would be lost with it. */
  unsent?: number;
  /** Whether the browser could not say how many. */
  isUnread?: boolean;
  /** Whether the browser did not clear what is held, though it was to. */
  isLeft?: boolean;
};

const focus = (heading: HTMLElement | null) => heading?.focus();

export function SignInPage({
  hasEnded = false,
  takesFocus = false,
  onSignedIn,
  onClear,
  unsent = 0,
  isUnread = false,
  isLeft = false,
}: SignInPageProps) {
  const { failure, isPending, attempt } = useAttempt();
  const [isUnfinished, setIsUnfinished] = useState(false);
  const [isWarned, setIsWarned] = useState(false);
  const prompt = hasEnded ? m.sign_in_again() : m.sign_in_prompt();

  // The page it stands in place of left its own name on the window.
  useLayoutEffect(() => {
    document.title = m.app_name();
  }, []);

  return (
    <main className={styles.door} data-page>
      <BlankStub
        below={
          <>
            <Button
              pending={isPending}
              onClick={() =>
                attempt(async () => {
                  await signIn();
                  setIsUnfinished(false);
                  await onSignedIn();
                })
              }
            >
              {m.sign_in()}
            </Button>
            {onClear && (
              <Button
                kind="quiet"
                onClick={(event) => {
                  const isLoss = !isLeft && (unsent > 0 || isUnread);
                  if (isLoss && !isWarned) return setIsWarned(true);
                  focusPageHeading(event.currentTarget);
                  onClear().catch(() => setIsUnfinished(true));
                }}
              >
                {isLeft ? m.try_again() : isWarned ? m.clear_device_anyway() : m.clear_device()}
              </Button>
            )}
            <p role="alert" className={styles.failure}>
              {failure?.message ??
                (isLeft
                  ? m.clear_failed()
                  : isUnfinished
                    ? m.clear_unfinished()
                    : isWarned && unsentWords(unsent, !isUnread))}
            </p>
            {/* Not once a session has ended: leaving would lose what is typed behind this page. */}
            {!hasEnded && (
              <div className={styles.actions}>
                <a className={styles.link} href="/privacy">
                  {m.privacy()}
                </a>
              </div>
            )}
          </>
        }
      >
        <h1 className={styles.wordmark} tabIndex={-1} ref={takesFocus ? focus : undefined}>
          {m.app_name()}
        </h1>
        <p role="status">{isPending ? m.device_prompt() : prompt}</p>
        {hasEnded && !isLeft && unsent > 0 && <p>{m.ended_unsent({ count: unsent })}</p>}
      </BlankStub>
    </main>
  );
}
