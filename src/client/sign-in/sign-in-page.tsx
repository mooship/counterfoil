import { useEffect, useId, useLayoutEffect, useState } from 'react';
import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { m } from '../paraglide/messages.js';
import { useIsOnline } from '../states/states.tsx';
import * as styles from './page.css.ts';
import { forgetParting, readParting } from './parting.ts';
import { signIn } from './passkeys.ts';
import { useAttempt } from './use-attempt.ts';

type SignInPageProps = {
  /** Whether it stands in front of a page that the owner was already using. */
  hasEnded?: boolean;
  /** When it has replaced what had focus. */
  takesFocus?: boolean;
  /** The button stays busy until this is done. */
  onSignedIn: () => void | Promise<void>;
  /** Offered where what the owner was using is still held, unseen, behind this page. */
  onClear?: (() => Promise<void>) | undefined;
  /** The browser would not clear its copy of the library. */
  isLeft?: boolean;
};

const focus = (heading: HTMLElement | null) => heading?.focus();

export function SignInPage({
  hasEnded = false,
  takesFocus = false,
  onSignedIn,
  onClear,
  isLeft = false,
}: SignInPageProps) {
  const { failure, isPending, attempt } = useAttempt();
  const [isUnfinished, setIsUnfinished] = useState(false);
  const isOnline = useIsOnline();
  const asked = hasEnded ? m.sign_in_again() : m.sign_in_prompt();
  const prompt = isOnline ? asked : m.sign_in_offline();
  // Said once. The heading is described by it, so that it is read as the focus arrives.
  const [parting] = useState(readParting);
  const partingId = useId();
  useEffect(() => forgetParting, []);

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
                  focusPageHeading(event.currentTarget);
                  onClear().catch(() => setIsUnfinished(true));
                }}
              >
                {m.clear_device()}
              </Button>
            )}
            <p role="alert" className={styles.failure}>
              {failure?.message ??
                (isLeft ? m.clear_failed() : isUnfinished && m.clear_unfinished())}
            </p>
            {/* The licence has everyone who uses a copy offered its source. */}
            <div className={styles.actions}>
              <a className={styles.link} href="/source">
                {m.about_code()}
              </a>
            </div>
          </>
        }
      >
        <h1
          className={styles.wordmark}
          tabIndex={-1}
          ref={takesFocus ? focus : undefined}
          aria-describedby={parting && partingId}
        >
          {m.app_name()}
        </h1>
        {parting && (
          <p id={partingId}>
            {parting === 'cleared'
              ? m.cleared_on_sign_out()
              : parting === 'deleted'
                ? m.delete_done()
                : m.delete_done_unclear()}
          </p>
        )}
        <p role="status">{isPending ? m.device_prompt() : prompt}</p>
      </BlankStub>
    </main>
  );
}
