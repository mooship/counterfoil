import { useId } from 'react';
import * as styles from './check-group.css.ts';

type CheckGroupProps<Value extends string> = {
  label: string;
  options: { value: Value; label: string }[];
  value: readonly Value[];
  onValueChange: (value: Value[]) => void;
};

/** Any number of a few, each short enough to sit beside the others. */
export function CheckGroup<Value extends string>({
  label,
  options,
  value,
  onValueChange,
}: CheckGroupProps<Value>) {
  const id = useId();

  return (
    <div className={styles.group}>
      <p id={id} className={styles.label}>
        {label}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset's legend cannot be laid out. */}
      <div className={styles.options} role="group" aria-labelledby={id}>
        {options.map((option) => (
          <label key={option.value} className={styles.option}>
            <input
              type="checkbox"
              className={styles.box}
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
