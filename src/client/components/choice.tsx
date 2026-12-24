import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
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
      <RadioGroup
        className={styles.options}
        aria-labelledby={id}
        aria-describedby={error && `${id}-error`}
        aria-invalid={error ? true : undefined}
        name={name}
        value={value}
        onValueChange={(chosen) => chosen !== null && onValueChange(chosen)}
      >
        {options.map((option) => (
          <label
            key={option.value}
            className={styles.option}
            htmlFor={`${id}-${option.value}-input`}
          >
            <Radio.Root
              id={`${id}-${option.value}-input`}
              className={styles.circle}
              value={option.value}
              aria-labelledby={`${id}-${option.value}`}
              aria-describedby={option.description && `${id}-${option.value}-more`}
            >
              <Radio.Indicator className={styles.dot} />
            </Radio.Root>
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
      </RadioGroup>
      {error && (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
