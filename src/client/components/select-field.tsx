import { Field } from '@base-ui/react/field';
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
  return (
    <Field.Root className={styles.field} name={name}>
      <Field.Label className={styles.label}>{label}</Field.Label>
      <Field.Control
        className={styles.control}
        render={<select />}
        value={value}
        onChange={(event) => onValueChange(event.currentTarget.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Field.Control>
    </Field.Root>
  );
}
