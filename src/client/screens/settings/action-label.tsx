import { visuallyHidden } from '../../design/visually-hidden.css.ts';

/** A short name for a button that is there once in each row, and one read out that says of which. */
export function ActionLabel({ short, full }: { short: string; full: string }) {
  return (
    <>
      <span aria-hidden="true">{short}</span>
      <span className={visuallyHidden}>{full}</span>
    </>
  );
}
