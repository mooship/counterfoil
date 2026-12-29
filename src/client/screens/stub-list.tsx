import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import { ListedTicket } from './listed-ticket.tsx';
import * as styles from './stubs.css.ts';

export function StubList({
  items,
  layout,
  headingLevel,
  hidesStatus = false,
}: {
  items: readonly ListedStub[];
  layout: ListLayout;
  headingLevel: 2 | 3 | 4;
  /** For a list in which all have the same one. */
  hidesStatus?: boolean;
}) {
  return (
    <ul className={styles.list[layout]}>
      {items.map((item) => (
        <li key={item.stub.id} className={styles.entry[layout]}>
          <ListedTicket
            {...item}
            layout={layout}
            headingLevel={headingLevel}
            hidesStatus={hidesStatus}
          />
        </li>
      ))}
    </ul>
  );
}
