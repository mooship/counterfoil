import type { MouseEvent, ReactNode } from 'react';
import * as styles from './button.css.ts';

/** The look alone, for the one button that is made without React. */
export const buttonClass = styles.button;

type ButtonProps = {
  /** Names the action: "Log viewing", never "Submit". */
  children: ReactNode;
  kind?: 'primary' | 'quiet' | 'plain' | 'danger';
  type?: 'button' | 'submit';
  /** Stops a second press, but keeps focus where it is. */
  pending?: boolean;
  /** For what cannot be done just now, such as to move the first of a list up. It keeps focus. */
  isUnavailable?: boolean;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onPointerEnter?: () => void;
  /** The ID of what says more, such as which of many the button is for. */
  describedBy?: string;
};

export function Button({
  children,
  kind = 'primary',
  type = 'button',
  pending = false,
  isUnavailable = false,
  onClick,
  onFocus,
  onBlur,
  onPointerEnter,
  describedBy,
}: ButtonProps) {
  return (
    <button
      className={styles.button({ kind, pending, isUnavailable })}
      type={type === 'submit' ? 'submit' : 'button'}
      // Not `disabled`, which would drop the focus.
      aria-disabled={pending || isUnavailable || undefined}
      aria-busy={pending || undefined}
      aria-describedby={describedBy}
      onClick={(event) => {
        // Also stops the form, which Enter in a field sends by pressing this.
        // Safari gives a pressed button no focus, and a sheet that it opens would then have
        // nothing to give it back to. Only for a real press: Enter in a field clicks its form's button.
        if (event.detail > 0) event.currentTarget.focus({ preventScroll: true });
        if (pending || isUnavailable) event.preventDefault();
        else onClick?.(event);
      }}
      onFocus={onFocus}
      onBlur={onBlur}
      onPointerEnter={onPointerEnter}
    >
      {children}
    </button>
  );
}
