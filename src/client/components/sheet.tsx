import { Dialog } from '@base-ui/react/dialog';
import { type ReactNode, useLayoutEffect, useState } from 'react';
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
  /** As high as a sheet may be on a phone, for one whose content is on its way and is long. */
  isTall?: boolean;
  /** Told that the person has moved by keyboard, so that what comes later can leave them be. */
  onTab?: () => void;
  children: ReactNode;
};

/**
 * An iPhone lays its keyboard over the page without making the page any smaller, so what stands
 * at the bottom would be under it. This tells the sheet how much is covered, and keeps the field
 * that is being typed into in sight.
 */
function aboveKeyboard(sheet: HTMLElement | null) {
  const view = window.visualViewport;
  if (!sheet || !view) return;
  const follow = () => {
    // Zoomed by a pinch, what is in view says nothing of a keyboard.
    const hidden = document.documentElement.clientHeight - view.height - view.offsetTop;
    const covered = view.scale > 1.01 ? 0 : Math.max(0, hidden);
    sheet.style.setProperty('--covered', `${covered}px`);
    const field = document.activeElement;
    if (covered > 0 && sheet.contains(field)) field?.scrollIntoView({ block: 'nearest' });
  };
  follow();
  view.addEventListener('resize', follow);
  view.addEventListener('scroll', follow);
  return () => {
    view.removeEventListener('resize', follow);
    view.removeEventListener('scroll', follow);
  };
}

/** Tells the sheet how high it is, which is how far it has to come up and to go down. */
function ownHeight(sheet: HTMLElement | null) {
  if (!sheet) return;
  const tell = () => sheet.style.setProperty('--height', `${sheet.offsetHeight}px`);
  tell();
  const sizes = new ResizeObserver(tell);
  sizes.observe(sheet, { box: 'border-box' });
  return () => sizes.disconnect();
}

function popup(sheet: HTMLElement | null) {
  const ends = [ownHeight(sheet), aboveKeyboard(sheet)];
  return () => {
    for (const end of ends) end?.();
  };
}

/**
 * A ticket still moving to its page is painted over all that has come since, and so is let go.
 * Not before it is ready: React takes that for a failure and reports it. Nothing of the new
 * screen is painted until then, so the page is not seen over the sheet in the meantime.
 */
function settleTickets(sheet: HTMLElement | null) {
  if (!sheet) return;
  const transition = document.activeViewTransition;
  transition?.ready.then(
    () => transition.skipTransition(),
    // Given up already, and so nothing is moving.
    () => {},
  );
}

/**
 * A dialog that is open as it is mounted is taken to have been there, and does not come in. So a
 * sheet is mounted closed and opened at once, unless it takes the place of one that is up, as
 * the verdict does of the wait for it.
 */
function useEntrance(open: boolean) {
  const [isUp, setIsUp] = useState(
    () => document.querySelector('[data-sheet][data-open]') !== null,
  );
  useLayoutEffect(() => setIsUp(true), []);
  return open && isUp;
}

/** Rises from the bottom on a phone, and opens in the middle of a wider screen. */
export function Sheet({
  open,
  onOpenChange,
  title,
  closeLabel,
  initialFocus,
  returnFocus,
  isTall,
  onTab,
  children,
}: SheetProps) {
  const isShown = useEntrance(open);
  return (
    <Dialog.Root open={isShown} onOpenChange={(isOpen) => onOpenChange(isOpen)}>
      <Dialog.Portal>
        <Dialog.Backdrop ref={settleTickets} className={styles.backdrop} />
        <Dialog.Popup
          ref={popup}
          data-sheet
          className={isTall ? `${styles.sheet} ${styles.tall}` : styles.sheet}
          initialFocus={initialFocus}
          finalFocus={returnFocus}
          onKeyDown={({ key }) => key === 'Tab' && onTab?.()}
        >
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
