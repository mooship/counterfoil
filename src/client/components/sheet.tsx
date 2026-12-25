import { Dialog } from '@base-ui/react/dialog';
import type { ComponentProps, ReactNode } from 'react';
import { button } from './button.css.ts';
import * as styles from './sheet.css.ts';

type SheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  closeLabel: string;
  /** Where focus goes on closing, if not back to what opened it. */
  finalFocus?: ComponentProps<typeof Dialog.Popup>['finalFocus'];
  children: ReactNode;
};

/** Rises from the bottom on a phone, and opens in the middle of a wider screen. */
export function Sheet({ open, onOpenChange, title, closeLabel, finalFocus, children }: SheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(isOpen) => onOpenChange(isOpen)}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.sheet} finalFocus={finalFocus}>
          <div className={styles.header}>
            <Dialog.Title className={styles.title}>{title}</Dialog.Title>
            <Dialog.Close className={button({ kind: 'quiet' })}>{closeLabel}</Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
