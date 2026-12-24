import { use, useState } from 'react';
import { Button } from '../components/button.tsx';
import * as styles from './page.css.ts';
import { signIn, signOut } from './requests.ts';
import { useAttempt } from './use-attempt.ts';

type SignInPageProps = {
  /** Whether this browser was already signed in when the page opened. */
  wasSignedIn: Promise<boolean>;
};

export function SignInPage({ wasSignedIn }: SignInPageProps) {
  const [isSignedIn, setIsSignedIn] = useState(use(wasSignedIn));
  const { failure, isPending, attempt } = useAttempt();

  const change = () =>
    attempt(async () => {
      await (isSignedIn ? signOut() : signIn());
      setIsSignedIn(!isSignedIn);
    });

  return (
    <main className={styles.page}>
      <h1 className={styles.heading}>Counterfoil</h1>
      <p role="status">
        {isSignedIn ? 'You are signed in.' : 'Sign in with your passkey to open your library.'}
      </p>
      {/* One button for both, so that keyboard focus stays on it when the page changes. */}
      <Button pending={isPending} onClick={change}>
        {isSignedIn ? 'Sign out' : 'Sign in'}
      </Button>
      <p role="alert" className={styles.failure}>
        {failure}
      </p>
    </main>
  );
}
