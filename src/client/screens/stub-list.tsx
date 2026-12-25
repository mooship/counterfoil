import { Stub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import { wordsOf } from './stub-words.ts';
import * as styles from './stubs.css.ts';

export function StubList({
  items,
  layout,
  headingLevel,
}: {
  items: readonly ListedStub[];
  layout: ListLayout;
  headingLevel: 2 | 3;
}) {
  return (
    <ul className={styles.list[layout]}>
      {items.map((item) => (
        <li key={item.stub.id} className={styles.entry[layout]}>
          {layout === 'grid' ? (
            <Stub
              {...wordsOf(item)}
              torn={item.stub.status === 'watched'}
              headingLevel={headingLevel}
            />
          ) : (
            <StubRow {...wordsOf(item)} headingLevel={headingLevel} />
          )}
        </li>
      ))}
    </ul>
  );
}
