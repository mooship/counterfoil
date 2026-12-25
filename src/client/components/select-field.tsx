import { useId } from 'react';
import * as styles from './select-field.css.ts';
import * as field from './text-field.css.ts';

type SelectFieldProps = {
  label: string;
  name: string;
  description?: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onValueChange: (value: string) => void;
};

/** One of many. The device's own list, which can be typed into or spun on a phone. */
export function SelectField({
  label,
  name,
  description,
  options,
  value,
  onValueChange,
}: SelectFieldProps) {
  const id = useId();
  return (
    <div className={field.field}>
      <label htmlFor={id} className={field.label}>
        {label}
      </label>
      <div className={styles.box}>
        <select
          id={id}
          name={name}
          className={styles.control}
          value={value}
          aria-describedby={description && `${id}-more`}
          onChange={(event) => onValueChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {description && (
        <p id={`${id}-more`} className={field.description}>
          {description}
        </p>
      )}
    </div>
  );
}
