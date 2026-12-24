import { Suspense } from 'react';
import { SetupPage } from './sign-in/setup-page.tsx';
import { SignInPage } from './sign-in/sign-in-page.tsx';

type AppProps = { path: string; wasSignedIn: Promise<boolean> };

export function App({ path, wasSignedIn }: AppProps) {
  if (path === '/setup') return <SetupPage />;
  return (
    <Suspense>
      <SignInPage wasSignedIn={wasSignedIn} />
    </Suspense>
  );
}
