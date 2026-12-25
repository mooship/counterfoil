import { type KeyboardEvent, useId } from 'react';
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

/** A phone's keyboard stays over the answers until its field is left. */
function leaveOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
}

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
  const id = useId();
  const isSearch = type === 'search';
  const describedBy = [description && `${id}-description`, error && `${id}-error`]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={labelHidden ? visuallyHidden : styles.label}>
        {label}
      </label>
      <span className={styles.frame}>
        {isSearch && (
          <svg
            className={styles.magnifier}
            viewBox="0 0 16 16"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <circle cx="6.5" cy="6.5" r="4.5" />
            <path d="M10 10l4.5 4.5" />
          </svg>
        )}
        <input
          id={id}
          name={name}
          className={isSearch ? styles.search : styles.control}
          type={type}
          autoComplete={autoComplete}
          required={required}
          placeholder={placeholder}
          maxLength={maxLength}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy || undefined}
          enterKeyHint={isSearch ? 'search' : undefined}
          onKeyDown={isSearch ? leaveOnEnter : undefined}
          {...(value === undefined ? {} : { value })}
          onChange={(event) => onValueChange?.(event.currentTarget.value)}
        />
      </span>
      {description && (
        <p id={`${id}-description`} className={styles.description}>
          {description}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
