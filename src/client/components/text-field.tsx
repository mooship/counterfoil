import { Field } from '@base-ui/react/field';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './text-field.css.ts';

type TextFieldProps = {
  label: string;
  name: string;
  description?: string;
  /** What is wrong and how to fix it. */
  error?: string | undefined;
  /** 'password' hides what is typed, for any secret. */
  type?: 'text' | 'search' | 'url' | 'password';
  autoComplete?: 'off';
  required?: boolean;
  value?: string;
  /** For a field whose place says what it is for. The label is still read out. */
  labelHidden?: boolean;
  placeholder?: string;
  maxLength?: number;
  onValueChange?: (value: string) => void;
};

export function TextField({
  label,
  name,
  description,
  error,
  type = 'text',
  autoComplete,
  required = false,
  value,
  labelHidden = false,
  placeholder,
  maxLength,
  onValueChange,
}: TextFieldProps) {
  return (
    <Field.Root className={styles.field} name={name} invalid={error !== undefined}>
      <Field.Label className={labelHidden ? visuallyHidden : styles.label}>{label}</Field.Label>
      <Field.Control
        className={styles.control}
        type={type}
        autoComplete={autoComplete}
        required={required}
        placeholder={placeholder}
        maxLength={maxLength}
        {...(value === undefined ? {} : { value })}
        {...(onValueChange ? { onValueChange } : {})}
      />
      {description && (
        <Field.Description className={styles.description}>{description}</Field.Description>
      )}
      <Field.Error className={styles.error} match={error !== undefined}>
        {error}
      </Field.Error>
    </Field.Root>
  );
}
