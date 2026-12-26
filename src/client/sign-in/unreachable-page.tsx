import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { m } from '../paraglide/messages.js';
import * as styles from './page.css.ts';

const focus = (heading: HTMLElement | null) => heading?.focus();

/** In place of sign-in, when the server or the page itself could not be had. */
export function UnreachablePage({
  title,
  message,
  takesFocus = false,
  action = m.try_again(),
  onRetry,
}: {
  title: string;
  message: string;
  /** When it has replaced what had focus. */
  takesFocus?: boolean;
  action?: string;
  onRetry: () => void;
}) {
  return (
    <main className={styles.door} data-page>
      <BlankStub below={<Button onClick={onRetry}>{action}</Button>}>
        <h1 className={styles.heading} tabIndex={-1} ref={takesFocus ? focus : undefined}>
          {title}
        </h1>
        <p role="status">{message}</p>
      </BlankStub>
    </main>
  );
}
