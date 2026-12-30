import { useId } from 'react';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as styles from './text-field.css.ts';

type TextFieldProps = {
  label: string;
  name: string;
  description?: string;
  /** What is wrong and how to fix it. */
  error?: string | undefined;
  /** 'password' hides what is typed, for any secret. */
  type?: 'text' | 'search' | 'url' | 'password' | 'date';
  /** Which keyboard a phone is to show. */
  inputMode?: 'numeric';
  /** The latest day of a date. */
  max?: string;
  autoComplete?: 'off';
  required?: boolean;
  value?: string;
  /** For a field whose place says what it is for. The label is still read out. */
  labelHidden?: boolean;
  placeholder?: string;
  maxLength?: number;
  onValueChange?: (value: string) => void;
  /** For a field whose Enter does something. It does not send the form. */
  onEnter?: () => void;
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
  inputMode,
  max,
  onValueChange,
  onEnter,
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
          data-empty={type === 'date' && !value ? true : undefined}
          autoComplete={autoComplete}
          required={required}
          placeholder={placeholder}
          maxLength={maxLength}
          inputMode={inputMode}
          max={max}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy || undefined}
          enterKeyHint={isSearch ? 'search' : undefined}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (onEnter) {
              event.preventDefault();
              onEnter();
              // A phone's keyboard stays over the answers until its field is left.
            } else if (isSearch) event.currentTarget.blur();
          }}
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
