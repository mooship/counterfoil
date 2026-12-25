import { Dialog } from '@base-ui/react/dialog';
import type { ReactNode } from 'react';
import { button } from './button.css.ts';
import * as styles from './sheet.css.ts';

type SheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  closeLabel: string;
  /** What has focus once it is open, if not what the dialog would choose. */
  initialFocus?: () => HTMLElement | null;
  /** Where focus goes once it is closed, if what opened it may be gone. Null leaves it to that. */
  returnFocus?: () => HTMLElement | null;
  children: ReactNode;
};

/** Rises from the bottom on a phone, and opens in the middle of a wider screen. */
export function Sheet({
  open,
  onOpenChange,
  title,
  closeLabel,
  initialFocus,
  returnFocus,
  children,
}: SheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={(isOpen) => onOpenChange(isOpen)}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.sheet} initialFocus={initialFocus} finalFocus={returnFocus}>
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
