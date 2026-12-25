import { Checkbox } from '@base-ui/react/checkbox';
import { CheckboxGroup } from '@base-ui/react/checkbox-group';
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
      <CheckboxGroup
        className={styles.options}
        aria-labelledby={id}
        value={[...value]}
        onValueChange={(chosen) => onValueChange(chosen as Value[])}
      >
        {options.map((option) => (
          <label
            key={option.value}
            className={styles.option}
            htmlFor={`${id}-${option.value}-input`}
          >
            <Checkbox.Root
              id={`${id}-${option.value}-input`}
              className={styles.box}
              name={option.value}
              aria-labelledby={`${id}-${option.value}`}
            >
              <Checkbox.Indicator className={styles.tick} />
            </Checkbox.Root>
            <span id={`${id}-${option.value}`} className={styles.name}>
              {option.label}
            </span>
          </label>
        ))}
      </CheckboxGroup>
    </div>
  );
}
