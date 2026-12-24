import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useId } from 'react';
import * as styles from './choice.css.ts';

type ChoiceProps<Value extends string> = {
  label: string;
  name: string;
  options: { value: Value; label: string; description?: string }[];
  value: Value;
  onValueChange: (value: Value) => void;
};

/** One of a few, each said in full. */
export function Choice<Value extends string>({
  label,
  name,
  options,
  value,
  onValueChange,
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
        name={name}
        value={value}
        onValueChange={onValueChange}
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
    </div>
  );
}
