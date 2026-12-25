import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useId } from 'react';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './segmented.css.ts';

type SegmentedProps<Value extends string> = {
  label: string;
  /** Where the choices say enough by themselves, the label is only read out. */
  labelHidden?: boolean;
  name: string;
  options: { value: Value; label: string }[];
  value: Value;
  onValueChange: (value: Value) => void;
};

/** One of two or three short choices, side by side. */
export function Segmented<Value extends string>({
  label,
  labelHidden = false,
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
      <RadioGroup
        className={styles.options}
        aria-labelledby={id}
        name={name}
        value={value}
        onValueChange={(chosen) => onValueChange(chosen as Value)}
      >
        {options.map((option) => (
          <Radio.Root key={option.value} className={styles.option} value={option.value}>
            {option.label}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
