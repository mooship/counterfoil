import { Suspense } from 'react';
import { ConsentPage, type ConsentPageProps } from './connect/consent-page.tsx';
import * as styles from './sign-in/page.css.ts';
import { SetupPage } from './sign-in/setup-page.tsx';
import { SignInPage } from './sign-in/sign-in-page.tsx';

type AppProps = {
  path: string;
  wasSignedIn: Promise<boolean>;
  /** Only at /authorize, where the Worker writes it into the page. */
  consentPage?: ConsentPageProps | undefined;
};

export function App({ path, wasSignedIn, consentPage }: AppProps) {
  if (consentPage) return <ConsentPage {...consentPage} />;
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
