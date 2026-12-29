import { type ComponentProps, type ReactNode, useId } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './stub.css.ts';
import { titleSizeFor } from './title-size.ts';

type StubProps = {
  name: string;
  /** Kind and year, already translated: "Series, 2023". */
  details: string;
  /** Always in words, because the colour means nothing. Left off where the list says it. */
  status?: string;
  /** `value` and `outOf` are drawn, and `label` is read aloud in their place. */
  rating?: { value: number | string; outOf: string; label: string } | undefined;
  colour: StubColour;
  /** A ticket is torn once its title has been watched. Changing this to true plays the tear. */
  torn: boolean;
  headingLevel: 1 | 2 | 3 | 4;
  /** The larger size, for a title's own page. */
  prominent?: boolean;
  headingProps?: Omit<ComponentProps<'h1'>, 'className' | 'children'>;
  /**
   * Makes all of the stub a link, the only one in it. It is given what covers the stub and
   * names the link after the title. It lies outside both halves, whose perforation would
   * cut off a press as well as the paint.
   */
  link?: (cover: { className: string; 'aria-labelledby': string }) => ReactNode;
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
  headingProps,
  link,
}: StubProps) {
  const Heading = `h${headingLevel}` as const;
  const nameId = useId();
  const stock = styles.stock({ colour });

  return (
    <article
      className={prominent ? `${styles.stub} ${styles.large}` : styles.stub}
      data-torn={torn || undefined}
    >
      <div className={`${styles.ticket} ${stock}`}>
        <Heading
          id={link && nameId}
          {...headingProps}
          className={styles.title({ size: titleSizeFor(name), prominent })}
        >
          {name}
        </Heading>
        <p className={styles.details}>{details}</p>
        <div className={styles.foot}>
          {status !== undefined && <p>{status}</p>}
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
      {link?.({ className: styles.cover, 'aria-labelledby': nameId })}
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
