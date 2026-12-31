import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import { ListedTicket } from './listed-ticket.tsx';
import * as styles from './stubs.css.ts';

/** How many tickets can be on the first screen, on any device. */
const ON_FIRST_SCREEN = 24;

export function StubList({
  items,
  layout,
  headingLevel,
  hidesStatus = false,
  before = 0,
  marksNext = false,
}: {
  items: readonly ListedStub[];
  layout: ListLayout;
  headingLevel: 2 | 3 | 4;
  /** For a list in which all have the same one. */
  hidesStatus?: boolean;
  /** How many tickets the screen has above this list. */
  before?: number;
  /** For the watchlist, whose first is what comes next. */
  marksNext?: boolean;
}) {
  return (
    <ul className={styles.list[layout]}>
      {items.map((item, at) => (
        <li
          key={item.stub.id}
          className={
            before + at < ON_FIRST_SCREEN
              ? styles.entry
              : `${styles.entry} ${styles.farDown[layout]}`
          }
        >
          <ListedTicket
            {...item}
            layout={layout}
            headingLevel={headingLevel}
            hidesStatus={hidesStatus}
            isNext={marksNext && at === 0}
          />
        </li>
      ))}
    </ul>
  );
}
