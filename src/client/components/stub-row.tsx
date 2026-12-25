import { type ReactNode, useId } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as stubStyles from './stub.css.ts';
import * as styles from './stub-row.css.ts';

type StubRowProps = {
  name: string;
  details: string;
  status: string;
  rating?: { value: number | string; outOf: string; label: string } | undefined;
  colour: StubColour;
  headingLevel: 1 | 2 | 3;
  /** Makes all of the row a link, as it does a whole stub. */
  link?: (cover: { className: string; 'aria-labelledby': string }) => ReactNode;
  /** Keeps the two lines of a phone, where the row is narrow though the screen is wide. */
  isNarrow?: boolean;
};

/** A stub seen edge on, for a long list: its colour, and what it says on a line or two. */
export function StubRow({
  name,
  details,
  status,
  rating,
  colour,
  headingLevel,
  link,
  isNarrow = false,
}: StubRowProps) {
  const Heading = `h${headingLevel}` as const;
  const nameId = useId();

  return (
    <article className={styles.row}>
      <span className={`${styles.edge} ${stubStyles.stock({ colour })}`} aria-hidden="true" />
      <div className={styles.face}>
        <div className={isNarrow ? styles.words : `${styles.words} ${styles.columns}`}>
          <Heading id={link && nameId} className={styles.name}>
            {name}
          </Heading>
          <p className={styles.details}>{details}</p>
          <p className={styles.status}>{status}</p>
        </div>
        <p className={styles.rating}>
          {rating && (
            <>
              <span aria-hidden="true">
                {rating.value}
                <span className={styles.outOf}>{rating.outOf}</span>
              </span>
              <span className={visuallyHidden}>{rating.label}</span>
            </>
          )}
        </p>
      </div>
      {link?.({ className: stubStyles.cover, 'aria-labelledby': nameId })}
    </article>
  );
}
