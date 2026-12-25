import type { ReactNode } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './stub.css.ts';
import { titleSizeFor } from './title-size.ts';

type StubProps = {
  name: string;
  /** Kind and year, already translated: "Series, 2023". */
  details: string;
  /** Always in words, because the colour means nothing. */
  status: string;
  /** `value` and `outOf` are drawn, and `label` is read aloud in their place. */
  rating?: { value: number | string; outOf: string; label: string } | undefined;
  colour: StubColour;
  /** A ticket is torn once its title has been watched. Changing this to true plays the tear. */
  torn: boolean;
  headingLevel: 1 | 2 | 3;
  /** The larger size, for a title's own page. */
  prominent?: boolean;
};

export function Stub({
  name,
  details,
  status,
  rating,
  colour,
  torn,
  headingLevel,
  prominent = false,
}: StubProps) {
  const Heading = `h${headingLevel}` as const;
  const stock = styles.stock({ colour });

  return (
    <article className={styles.stub} data-torn={torn || undefined}>
      <div className={`${styles.ticket} ${stock}`}>
        <Heading className={styles.title({ size: titleSizeFor(name), prominent })}>{name}</Heading>
        <p className={styles.details}>{details}</p>
        <div className={styles.foot}>
          <p>{status}</p>
          {rating && (
            <p>
              <span className={styles.rating} aria-hidden="true">
                {rating.value}
                <span className={styles.outOf}>{rating.outOf}</span>
              </span>
              <span className={visuallyHidden}>{rating.label}</span>
            </p>
          )}
        </div>
      </div>
      <div className={`${styles.end} ${stock}`} aria-hidden="true" />
      <span className={`${styles.trace} ${stock}`} aria-hidden="true" data-trace />
    </article>
  );
}

/**
 * A ticket with nothing printed on it yet, which holds what would put something on one. With
 * something for the part that tears off, it stands upright, torn across.
 */
export function BlankStub({ children, below }: { children: ReactNode; below?: ReactNode }) {
  const upright = below !== undefined;
  return (
    <div className={upright ? styles.blankUpright : styles.blank} data-blank>
      <div className={upright ? styles.uprightFace : styles.blankFace}>{children}</div>
      {upright ? (
        <div className={styles.uprightEnd}>{below}</div>
      ) : (
        <div className={styles.blankEnd} aria-hidden="true" />
      )}
    </div>
  );
}
