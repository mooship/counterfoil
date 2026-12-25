import { Link } from '@tanstack/react-router';
import * as styles from '../frame/frame.css.ts';
import { m } from '../paraglide/messages.js';
import { stateOf } from './change.ts';
import { useIsKept, useQueue } from './queue.ts';

/** Above every screen for as long as something the owner did has not reached the library. */
export function WaitingNotice() {
  const queue = useQueue();
  const isKept = useIsKept();
  if (queue.length === 0) return null;
  const waiting = queue.filter((change) => stateOf(change) === 'waiting').length;
  const others = queue.length - waiting;
  // Widened, because the router's types know only the addresses that are written out.
  const to: string = '/waiting';

  return (
    <div className={styles.notice}>
      <div role="status">
        {waiting > 0 && <p>{m.waiting_count({ count: waiting })}</p>}
        {others > 0 && <p>{m.waiting_need_you({ count: others })}</p>}
        {!isKept && <p>{m.waiting_not_kept()}</p>}
      </div>
      <Link to={to} className={styles.link}>
        {m.waiting_see()}
      </Link>
    </div>
  );
}
