import { Button as BaseButton } from '@base-ui/react/button';
import type { MouseEvent, ReactNode } from 'react';
import * as styles from './button.css.ts';

type ButtonProps = {
  /** Names the action: "Log viewing", never "Submit". */
  children: ReactNode;
  kind?: 'primary' | 'quiet' | 'danger';
  type?: 'button' | 'submit';
  /** Stops a second press, but keeps focus where it is. */
  pending?: boolean;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onPointerEnter?: () => void;
};

export function Button({
  children,
  kind = 'primary',
  type = 'button',
  pending = false,
  onClick,
  onFocus,
  onBlur,
  onPointerEnter,
}: ButtonProps) {
  return (
    <BaseButton
      className={styles.button({ kind, pending })}
      type={type}
      disabled={pending}
      focusableWhenDisabled
      aria-busy={pending || undefined}
      onClick={onClick}
      onFocus={onFocus}
      onBlur={onBlur}
      onPointerEnter={onPointerEnter}
    >
      {children}
    </BaseButton>
  );
}
