import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import * as styles from './page.css.ts';
import { signIn } from './requests.ts';
import { useAttempt } from './use-attempt.ts';

type SignInPageProps = {
  /** Whether it stands in front of a page that the owner was already using. */
  hasEnded?: boolean;
  /** When it has replaced what had focus. */
  takesFocus?: boolean;
  onSignedIn: () => void;
};

const focus = (heading: HTMLElement | null) => heading?.focus();

export function SignInPage({ hasEnded = false, takesFocus = false, onSignedIn }: SignInPageProps) {
  const { failure, isPending, attempt } = useAttempt();
  const prompt = hasEnded ? m.sign_in_again() : m.sign_in_prompt();

  return (
    <main className={styles.page}>
      <h1 className={styles.wordmark} tabIndex={-1} ref={takesFocus ? focus : undefined}>
        {m.app_name()}
      </h1>
      <p role="status">{isPending ? m.device_prompt() : prompt}</p>
      <div className={styles.actions}>
        <Button
          pending={isPending}
          onClick={() =>
            attempt(async () => {
              await signIn();
              onSignedIn();
            })
          }
        >
          {m.sign_in()}
        </Button>
      </div>
      <p role="alert" className={styles.failure}>
        {failure?.message}
      </p>
    </main>
  );
}
