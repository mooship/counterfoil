import { type ReactNode, useId } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as stubStyles from './stub.css.ts';
import * as styles from './stub-row.css.ts';

type StubRowProps = {
  name: string;
  details: string;
  status?: string;
  rating?: { value: number | string; outOf: string; label: string } | undefined;
  colour: StubColour;
  headingLevel: 1 | 2 | 3;
  /** Makes all of the row a link, as it does a whole stub. */
  link?: (cover: { className: string; 'aria-labelledby': string }) => ReactNode;
  /** Keeps the name above the rest, where a row is wide but has only a part of the screen. */
  stacked?: boolean;
  /** For what is described by the name, such as a button that each row repeats. */
  nameId?: string;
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
  stacked = false,
  nameId: givenId,
}: StubRowProps) {
  const Heading = `h${headingLevel}` as const;
  const ownId = useId();
  const nameId = givenId ?? ownId;

  return (
    <article className={styles.row}>
      <span className={`${styles.edge} ${stubStyles.stock({ colour })}`} aria-hidden="true" />
      <div className={styles.face}>
        <div className={stacked ? styles.words : `${styles.words} ${styles.columns}`}>
          <Heading id={link || givenId ? nameId : undefined} className={styles.name}>
            {name}
          </Heading>
          <p className={styles.details}>{details}</p>
          {status !== undefined && <p className={styles.status}>{status}</p>}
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
