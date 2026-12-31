import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { Stub } from '../components/stub.tsx';
import { ADD_AGAIN } from '../frame/tabs.ts';
import { m } from '../paraglide/messages.js';
import { titleQuery } from '../server/later-queries.ts';
import * as styles from './add.css.ts';
import { loadLogSheet } from './log/load-log-sheet.ts';
import type { Logged } from './log/log-sheet.tsx';
import { useLogForm } from './log/use-log-form.tsx';
import { ratingOf, statusLabel } from './stub-face.ts';

/** When the tab is about to be pressed. A failure is met, and said, when the form is opened. */
export const prepareAdd = () => void loadLogSheet().catch(() => {});

/**
 * The tab opens the form. What is left on the page is what was just saved, and the way to
 * the next one.
 */
export function AddScreen() {
  const form = useLogForm('add');
  const [saved, setSaved] = useState<Logged>();
  const button = useRef<HTMLDivElement>(null);
  // Set on the way to what was just saved, so that coming back does not open the form over it.
  const isAway = useRef(false);

  const arrive = useEffectEvent(() => {
    if (!isAway.current) form.open({ mode: 'add' });
    isAway.current = false;
  });
  // Effects run again when a tab that was kept is shown.
  useEffect(() => arrive(), []);

  const again = useEffectEvent(() => form.open({ mode: 'add' }));
  useEffect(() => {
    const pressed = () => again();
    addEventListener(ADD_AGAIN, pressed);
    return () => removeEventListener(ADD_AGAIN, pressed);
  }, []);

  return (
    <div className={styles.add}>
      {saved ? (
        <section className={styles.saved} aria-label={m.added_heading()}>
          <Saved
            key={saved.titleId}
            saved={saved}
            isShown={!form.isOpen}
            onLeave={() => (isAway.current = true)}
          />
        </section>
      ) : (
        <p>{m.add_intro()}</p>
      )}
      <div ref={button} className={styles.again}>
        <Button onFocus={form.prepare} onClick={() => form.open({ mode: 'add' })}>
          {saved ? m.add_again() : m.add_heading()}
        </Button>
      </div>
      {form.failure}
      {form.Form && (
        <form.Form
          {...form.props}
          onSaved={setSaved}
          onUndone={() => setSaved(undefined)}
          // Opened by arriving, there is nothing to go back to but the way to open it again.
          returnFocus={() => button.current?.querySelector('button') ?? null}
        />
      )}
    </div>
  );
}

/** The stub of what was saved, which tears as it comes into view if that marked it watched. */
function Saved({
  saved,
  isShown,
  onLeave,
}: {
  saved: Logged;
  isShown: boolean;
  onLeave: () => void;
}) {
  const { titleId, name, details, status, rating, colour, wasWatched } = saved;
  const isWatched = status === 'watched';
  const [isTorn, setIsTorn] = useState(isWatched && wasWatched);
  // What was logged may be all that is out, which only the title's page is told.
  const { data } = useQuery({ ...titleQuery(titleId), enabled: status === 'watching' });

  useEffect(() => {
    if (!isShown || !isWatched || isTorn) return;
    // Once it has been drawn whole, or there is nothing to tear.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setIsTorn(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [isShown, isWatched, isTorn]);

  // Widened, because the router's types know only the addresses that are written out.
  const address: string = `/titles/${titleId}`;
  return (
    <Stub
      name={name}
      details={details}
      status={statusLabel(status, status === 'watching' && data?.isUpToDate)}
      rating={rating === null ? undefined : ratingOf(rating)}
      colour={colour}
      torn={isTorn}
      headingLevel={2}
      link={(cover) => <Link to={address} state={{ from: '/add' }} onClick={onLeave} {...cover} />}
    />
  );
}
