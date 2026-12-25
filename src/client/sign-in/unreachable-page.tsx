import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import * as styles from './page.css.ts';

/** In place of sign-in, when the server has not said whether anyone is signed in. */
export function UnreachablePage({ onRetry }: { onRetry: () => void }) {
  return (
    <main className={styles.page}>
      <h1 className={styles.heading}>{m.unreachable_title()}</h1>
      <p role="status">{m.unreachable()}</p>
      <div className={styles.actions}>
        <Button onClick={onRetry}>{m.try_again()}</Button>
      </div>
    </main>
  );
}
