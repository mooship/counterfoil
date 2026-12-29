import { button } from '../components/button.css.ts';
import * as segmented from '../components/segmented.css.ts';
import { m } from '../paraglide/messages.js';
import * as library from '../screens/stubs.css.ts';
import * as styles from './states.css.ts';

/** As many as fill the first screen of a phone, and two rows of a wide one. */
const STUBS = [1, 2, 3, 4, 5, 6];

/** The room that a choice of a few words takes, unseen, so that the search is as wide as it will be. */
function Choice({ words }: { words: readonly string[] }) {
  return (
    <div className={styles.unseen}>
      <div className={segmented.options}>
        {words.map((word) => (
          <span key={word} className={`${segmented.narrow} ${styles.ghost}`} data-words={word} />
        ))}
      </div>
    </div>
  );
}

/**
 * The library before it has arrived: its search field and first stubs, each where it will be. It
 * has no text, only what a screen reader passes over, so that the wait is said once.
 */
export function LibraryBlanks() {
  return (
    <div aria-hidden="true">
      <div className={library.tools}>
        <div className={library.search}>
          <div className={styles.blankField} data-blank="search" />
        </div>
        <Choice words={[m.kind_all(), m.filter_films(), m.filter_series()]} />
        <div className={styles.unseen}>
          <span
            className={`${button({ kind: 'quiet' })} ${styles.ghost}`}
            data-words={m.filters_open()}
          />
        </div>
        <p className={library.count} />
        <div className={library.layout}>
          <Choice words={[m.layout_grid(), m.layout_list()]} />
        </div>
      </div>
      <div className={`${library.list.grid} ${styles.firstStubs}`}>
        {STUBS.map((each) => (
          <div key={each} className={styles.blankStub} data-blank="stub" />
        ))}
      </div>
    </div>
  );
}
