import { useEffect, useRef } from 'react';
import * as styles from './settings.css.ts';

/** Why something long failed, brought into view, as large text can put it under the bar of tabs. */
export function FailureNotice({ children }: { children: string | undefined }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const words = alert.current;
    // Whoever has gone on elsewhere is left there.
    const about = words?.closest('li') ?? words?.parentElement;
    if (children && about?.contains(document.activeElement)) {
      words?.scrollIntoView({ block: 'nearest' });
    }
  }, [children]);
  return (
    <p ref={alert} role="alert" className={styles.failure}>
      {children}
    </p>
  );
}
