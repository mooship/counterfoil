import { useId } from 'react';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './segmented.css.ts';

type SegmentedProps<Value extends string> = {
  label: string;
  /** Where the choices say enough by themselves, the label is only read out. */
  labelHidden?: boolean;
  /** Narrower choices, for where they share a line with other controls. */
  compact?: boolean;
  name: string;
  options: { value: Value; label: string }[];
  value: Value;
  onValueChange: (value: Value) => void;
};

/** One of two or three short choices, side by side. */
export function Segmented<Value extends string>({
  label,
  labelHidden = false,
  compact = false,
  name,
  options,
  value,
  onValueChange,
}: SegmentedProps<Value>) {
  const id = useId();

  return (
    <div className={styles.group}>
      <p id={id} className={labelHidden ? visuallyHidden : styles.label}>
        {label}
      </p>
      <div className={styles.options} role="radiogroup" aria-labelledby={id}>
        {options.map((option) => (
          <label key={option.value} className={compact ? styles.narrow : styles.option}>
            <input
              type="radio"
              className={styles.input}
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onValueChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}
