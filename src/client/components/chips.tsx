import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './chips.css.ts';

type ChipsProps = {
  label: string;
  chips: { key: string; label: string; onRemove: () => void }[];
  /** Read out before each chip's words: "Remove filter:". */
  removeLabel: string;
  clearLabel: string;
  onClear: () => void;
  /** The last chip has gone, and focus must go somewhere. */
  onEmptied: () => void;
};

/** What is narrowing a list, each part of which can be taken away. */
export function Chips({ label, chips, removeLabel, clearLabel, onClear, onEmptied }: ChipsProps) {
  if (chips.length === 0) return null;

  /** The next chip, or the one before, takes the focus of the one that goes. */
  function remove(button: HTMLButtonElement, onRemove: () => void) {
    const all = [...(button.closest('ul')?.querySelectorAll<HTMLElement>('[data-chip]') ?? [])];
    const at = all.indexOf(button);
    const next = all[at + 1] ?? all[at - 1];
    if (next) next.focus();
    else onEmptied();
    onRemove();
  }

  return (
    <ul className={styles.chips} aria-label={label}>
      {chips.map((chip) => (
        <li key={chip.key}>
          <button
            type="button"
            data-chip
            className={styles.chip}
            onClick={(event) => remove(event.currentTarget, chip.onRemove)}
          >
            <span className={styles.pill} data-pill>
              <span className={visuallyHidden}>{removeLabel} </span>
              {chip.label}
              <span className={styles.cross} aria-hidden="true" />
            </span>
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          className={styles.clear}
          onClick={() => {
            onEmptied();
            onClear();
          }}
        >
          {clearLabel}
        </button>
      </li>
    </ul>
  );
}
