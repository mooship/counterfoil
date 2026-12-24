import { Suspense } from 'react';
import * as styles from './sign-in/page.css.ts';
import { SetupPage } from './sign-in/setup-page.tsx';
import { SignInPage } from './sign-in/sign-in-page.tsx';

type AppProps = { path: string; wasSignedIn: Promise<boolean> };

export function App({ path, wasSignedIn }: AppProps) {
  if (path === '/setup') return <SetupPage />;
  return (
    <Suspense
      fallback={
        <main className={styles.page}>
          <p className={styles.waiting}>Checking whether you are signed in.</p>
        </main>
      }
    >
      <SignInPage wasSignedIn={wasSignedIn} />
    </Suspense>
  );
}
