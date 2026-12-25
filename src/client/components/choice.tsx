import { useId } from 'react';
import * as styles from './choice.css.ts';

type ChoiceProps<Value extends string> = {
  label: string;
  name: string;
  options: { value: Value; label: string; description?: string }[];
  /** Null until something is chosen. */
  value: Value | null;
  onValueChange: (value: Value) => void;
  /** What is wrong and how to fix it. */
  error?: string | undefined;
};

/** One of a few, each said in full. */
export function Choice<Value extends string>({
  label,
  name,
  options,
  value,
  onValueChange,
  error,
}: ChoiceProps<Value>) {
  const id = useId();

  return (
    <div className={styles.group}>
      <p id={id} className={styles.label}>
        {label}
      </p>
      <div
        className={styles.options}
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={error && `${id}-error`}
        aria-invalid={error ? true : undefined}
      >
        {options.map((option) => (
          <label key={option.value} className={styles.option}>
            <input
              type="radio"
              className={styles.circle}
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onValueChange(option.value)}
              aria-labelledby={`${id}-${option.value}`}
              aria-describedby={option.description && `${id}-${option.value}-more`}
            />
            <span className={styles.words}>
              <span id={`${id}-${option.value}`} className={styles.name}>
                {option.label}
              </span>
              {option.description && (
                <span id={`${id}-${option.value}-more`} className={styles.description}>
                  {option.description}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
