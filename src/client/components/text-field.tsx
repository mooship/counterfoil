import { Field } from '@base-ui/react/field';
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
  onValueChange,
}: TextFieldProps) {
  return (
    <Field.Root className={styles.field} name={name} invalid={error !== undefined}>
      <Field.Label className={styles.label}>{label}</Field.Label>
      <Field.Control
        className={styles.control}
        type={type}
        autoComplete={autoComplete}
        required={required}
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
