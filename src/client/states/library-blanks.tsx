import { button } from '../components/button.css.ts';
import * as segmented from '../components/segmented.css.ts';
import * as stub from '../components/stub.css.ts';
import * as row from '../components/stub-row.css.ts';
import * as field from '../components/text-field.css.ts';
import { m } from '../paraglide/messages.js';
import { readLayout, readStartsWatched } from '../screens/list-layout.ts';
import { detailsOf } from '../screens/stub-face.ts';
import * as library from '../screens/stubs.css.ts';
import * as styles from './states.css.ts';

/** As many as fill the first screen: whole stubs, or the lower rows of them. */
const STUBS = { grid: 6, list: 12 };

const places = (count: number) => Array.from({ length: count }, (_, at) => `blank ${at + 1}`);

/** Words that are measured and not read: a name of one line, and what a film says of itself. */
const NAME = '\u00a0';
const details = () => detailsOf({ kind: 'film', year: 2000, endYear: null });

/** The room that a choice of a few words takes. */
function Choice({ words }: { words: readonly string[] }) {
  return (
    <div className={segmented.group}>
      <div className={segmented.options}>
        {words.map((word) => (
          <span key={word} className={`${segmented.narrow} ${styles.ghost}`} data-words={word} />
        ))}
      </div>
    </div>
  );
}

/** A stub with a short name and no rating, built as one is, so that it is as high. */
function BlankTicket() {
  return (
    <div className={`${stub.stub} ${styles.surface}`} data-blank="stub">
      <div className={`${stub.ticket} ${styles.unseen}`}>
        <div
          className={`${stub.title({ size: 'short', prominent: false })} ${styles.ghost}`}
          data-words={NAME}
        />
        <p className={`${stub.details} ${styles.ghost}`} data-words={details()} />
        <div className={stub.foot} />
      </div>
    </div>
  );
}

/** The same seen edge on, as a list has it. */
function BlankRow() {
  return (
    <div className={`${row.row} ${styles.surface}`} data-blank="stub">
      <span />
      <div className={`${row.face} ${styles.unseen}`}>
        <div className={`${row.words} ${row.columns}`}>
          <div className={`${row.name} ${styles.ghost}`} data-words={NAME} />
          <p className={`${row.details} ${styles.ghost}`} data-words={details()} />
        </div>
        <p className={row.rating} />
      </div>
    </div>
  );
}

/** The room of the heading over what was watched, with its sort beside it. */
function SortedHeading() {
  return (
    <div className={`${library.sorted} ${styles.unseen}`}>
      <div className={`${library.heading} ${styles.ghost}`} data-words={m.status_watched()} />
      {/* A list with its choices, as each system gives one a width of its own. */}
      <div>
        <select tabIndex={-1} className={field.select}>
          {[m.order_latest(), m.order_rating(), m.order_name()].map((words) => (
            <option key={words}>{words}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

/**
 * The library before it has arrived: its search field and first stubs, each where it will be. What
 * stands round them is built as the screen builds it and is not seen, so that it wraps as that
 * does. It has no text, and a screen reader passes over it, so that the wait is said once.
 */
export function LibraryBlanks() {
  const layout = readLayout();
  const Blank = layout === 'list' ? BlankRow : BlankTicket;
  const isWatched = readStartsWatched();

  return (
    <>
      <div className={library.tools} aria-hidden="true">
        <div className={library.search}>
          <div
            className={`${field.search} ${styles.blankField} ${styles.ghost}`}
            data-words={NAME}
            data-blank="search"
          />
        </div>
        <div className={styles.unseen}>
          <Choice words={[m.kind_all(), m.filter_films(), m.filter_series()]} />
        </div>
        <div className={styles.unseen}>
          {/* A button, which the browser gives room that a span has not. */}
          <button
            type="button"
            tabIndex={-1}
            className={`${button({ kind: 'quiet' })} ${styles.ghost}`}
            data-words={m.filters_open()}
          />
        </div>
        <p className={library.count} />
        <div className={`${library.layout} ${styles.unseen}`}>
          <Choice words={[m.layout_grid(), m.layout_list()]} />
        </div>
      </div>
      <div className={library.section} aria-hidden="true">
        {isWatched ? (
          <SortedHeading />
        ) : (
          <div
            className={`${library.heading} ${styles.unseen} ${styles.ghost}`}
            data-words={m.watching_heading()}
          />
        )}
        <div className={library.group}>
          {/* The year of what was watched, or that it has no date. */}
          {isWatched && (
            <div
              className={`${library.groupHeading} ${styles.unseen} ${styles.ghost}`}
              data-words={m.group_no_date()}
            />
          )}
          <div className={library.list[layout]}>
            {places(STUBS[layout]).map((place) => (
              <Blank key={place} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
