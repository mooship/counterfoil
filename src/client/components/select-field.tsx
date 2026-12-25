import { useId } from 'react';
import * as styles from './text-field.css.ts';

type SelectFieldProps = {
  label: string;
  name: string;
  options: { value: string; label: string }[];
  value: string;
  onValueChange: (value: string) => void;
};

/** One of many, in the list that the device itself draws, which a phone does best. */
export function SelectField({ label, name, options, value, onValueChange }: SelectFieldProps) {
  const id = useId();

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <span className={styles.frame}>
        <select
          id={id}
          name={name}
          className={styles.select}
          value={value}
          onChange={(event) => onValueChange(event.currentTarget.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <svg className={styles.arrow} viewBox="0 0 16 16" strokeWidth="1.5" aria-hidden="true">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </span>
    </div>
  );
}
