import { Link } from '@tanstack/react-router';
import type { ReactNode, Ref } from 'react';
import * as styles from './rows.css.ts';

/** A quiet list of things, each with what can be done about it. */
export function Rows({ children }: { children: ReactNode }) {
  return <ul className={styles.rows}>{children}</ul>;
}

type RowProps = {
  name: string;
  headingLevel: 2 | 3;
  /** Set as on a stub, for the name of a title. */
  isTitle?: boolean;
  /** It can take focus, for when what had it in this row is gone, or the row is new. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** By which a button in the row can say what it is for. */
  headingId?: string;
  /** The page of what it names. */
  to?: string | undefined;
  /** What to say about it. */
  children?: ReactNode;
  /** What to do about it: a button. */
  action?: ReactNode;
};

export function Row({
  name,
  headingLevel,
  isTitle = false,
  headingRef,
  headingId,
  to,
  children,
  action,
}: RowProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <li className={styles.row}>
      <div className={styles.words}>
        <Heading
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className={isTitle ? styles.titleName : styles.name}
        >
          {to ? (
            <Link to={to} className={styles.nameLink}>
              {name}
            </Link>
          ) : (
            name
          )}
        </Heading>
        {children}
      </div>
      {action}
    </li>
  );
}

/** The smaller words of a row. */
export function Detail({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className={styles.detail}>
      {children}
    </p>
  );
}

/** What is inside a link that is a row: give the link `rowLink` as its class. */
export function RowLinkWords({ name, detail }: { name: string; detail: string }) {
  return (
    <>
      <span className={styles.words}>
        <span className={styles.name}>{name}</span>
        <span className={styles.detail}>{detail}</span>
      </span>
      <span className={styles.onwards} aria-hidden="true" />
    </>
  );
}

export const rowLink = styles.link;
