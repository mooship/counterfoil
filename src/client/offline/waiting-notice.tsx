import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { button } from '../components/button.css.ts';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { m } from '../paraglide/messages.js';
import * as styles from '../states/states.css.ts';
import { stateOf } from './change.ts';
import { useIsKept, useMade, useQueue } from './queue.ts';

// Widened, because the router's types know only the addresses that are written out.
const WAITING: string = '/waiting';

/** Whether the last of what waited was sent while this page was open. */
function useIsSent(path: string, ids: readonly string[]): boolean {
  const made = useMade();
  const [last, setLast] = useState({ ids, sentOn: '' });
  if (ids.join() !== last.ids.join()) {
    // What was only let go of is not in there.
    const isSent = last.ids.some((id) => made.some(([each]) => each === id));
    setLast({ ids, sentOn: ids.length === 0 && isSent ? path : '' });
  } else if (last.sentOn && last.sentOn !== path) {
    setLast({ ids, sentOn: '' });
  }
  return last.sentOn === path;
}

/**
 * Above every screen for as long as something the owner did has not reached the library, and then
 * once to say that it has. Its status is always in the page, as one that arrives with its words
 * is often not announced. The page that lists what waits shows all of this itself.
 */
export function WaitingNotice({ path }: { path: string }) {
  const queue = useQueue();
  const isKept = useIsKept();
  const isSent = useIsSent(
    path,
    queue.map(({ id }) => id),
  );
  const isListed = path === WAITING;
  const waiting = queue.filter((change) => stateOf(change) === 'waiting').length;
  const others = queue.length - waiting;
  const isAtRisk = !isKept && queue.length > 0;
  const isShown = isAtRisk || (!isListed && (queue.length > 0 || isSent));

  return (
    <div className={isShown ? styles.unsent : styles.unsaid}>
      <div role="status">
        <div className={isListed ? visuallyHidden : undefined}>
          {waiting > 0 && <p>{m.waiting_count({ count: waiting })}</p>}
          {others > 0 && <p>{m.waiting_need_you({ count: others })}</p>}
          {isSent && <p>{m.waiting_sent()}</p>}
        </div>
        {isAtRisk && <p>{m.waiting_not_kept()}</p>}
      </div>
      {!isListed && queue.length > 0 && (
        <Link to={WAITING} className={button({ kind: 'quiet' })}>
          {m.waiting_see()}
        </Link>
      )}
    </div>
  );
}
