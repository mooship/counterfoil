import { useId } from 'react';
import * as styles from './text-area.css.ts';

type TextAreaProps = {
  label: string;
  name: string;
  value: string;
  maxLength?: number;
  onValueChange: (value: string) => void;
};

/** Words of any length, in a field that grows with them. */
export function TextArea({ label, name, value, maxLength, onValueChange }: TextAreaProps) {
  const id = useId();

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      {/* The copy beneath gives the field its height, in every browser. */}
      <div className={styles.grow} data-copy={value}>
        <textarea
          id={id}
          name={name}
          className={styles.control}
          rows={2}
          maxLength={maxLength}
          value={value}
          onChange={(event) => onValueChange(event.currentTarget.value)}
        />
      </div>
    </div>
  );
}
