import { useId } from 'react';
import * as styles from './pills.css.ts';

type PillsProps<Value extends string> = {
  label: string;
  options: { value: Value; label: string }[];
  value: readonly Value[];
  onValueChange: (value: Value[]) => void;
};

/** A few words each, any number of which are tapped on and off. */
export function Pills<Value extends string>({
  label,
  options,
  value,
  onValueChange,
}: PillsProps<Value>) {
  const id = useId();

  return (
    <div className={styles.group}>
      <p id={id} className={styles.label}>
        {label}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset's legend cannot be laid out. */}
      <div className={styles.pills} role="group" aria-labelledby={id}>
        {options.map((option) => (
          <label key={option.value} className={styles.pill}>
            <input
              type="checkbox"
              className={styles.input}
              name={option.value}
              checked={value.includes(option.value)}
              onChange={(event) =>
                onValueChange(
                  event.currentTarget.checked
                    ? [...value, option.value]
                    : value.filter((chosen) => chosen !== option.value),
                )
              }
            />
            <span className={styles.name}>{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
