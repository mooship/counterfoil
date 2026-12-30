import type { ReactNode } from 'react';
import { Button } from '../../components/button.tsx';
import { m } from '../../paraglide/messages.js';
import * as styles from './log.css.ts';

/** The bar under the fields: what is being done, what went wrong and what can be pressed. */
export function Foot({
  isPlain,
  isPending,
  failure,
  children,
}: {
  /** With nothing to press, there is no bar. */
  isPlain?: boolean;
  isPending: boolean;
  failure: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={isPlain ? styles.unfoot : styles.foot}>
      <p role="status" className={styles.news}>
        {isPending && m.saving()}
      </p>
      <div role="alert" className={styles.failure}>
        {failure}
      </div>
      {children}
    </div>
  );
}

/** Asked in the sheet itself, in place of the button that saves. */
export function Question({
  question,
  keep,
  act,
  kind = 'primary',
  onKeep,
  onAct,
}: {
  question: string;
  keep: string;
  act: string;
  kind?: 'primary' | 'danger';
  onKeep: () => void;
  onAct: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be a form control in a form.
    <div
      role="group"
      aria-labelledby="question"
      className={styles.question}
      ref={(group) => group?.querySelector('button')?.focus()}
    >
      <p id="question">{question}</p>
      <div className={styles.choices}>
        <Button kind="quiet" onClick={onKeep}>
          {keep}
        </Button>
        {/* The second half of a double press on the button that this took the place of would
            land here, and answer what has not been read. */}
        <Button kind={kind} onClick={(event) => event.detail < 2 && onAct()}>
          {act}
        </Button>
      </div>
    </div>
  );
}

export function Unsaved({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <Question
      question={m.unsaved_question()}
      keep={m.keep_editing()}
      act={m.discard()}
      kind="danger"
      onKeep={onKeep}
      onAct={onDiscard}
    />
  );
}

/** The first field as it is read, and of a set of choices the one that is made. */
export function firstField(root: HTMLElement | null): HTMLElement | null {
  const first = root?.querySelector<HTMLInputElement>('select, input, textarea');
  if (first?.type !== 'radio') return first ?? null;
  return root?.querySelector<HTMLElement>(`input[name="${first.name}"]:checked`) ?? first;
}

/**
 * Focus for what has come into a sheet: the first field, unless the person moved by keyboard
 * while it was on its way, and is still on what they moved to.
 */
export function focusArrived(body: HTMLElement, hasMoved: boolean) {
  const sheet = body.closest('[role="dialog"]');
  const at = document.activeElement;
  if (hasMoved && at !== sheet && sheet?.contains(at)) return;
  const field = firstField(body);
  field?.focus({ preventScroll: true });
  // With large text it can be below what is shown. Only the sheet scrolls, as it is fixed.
  field?.scrollIntoView({ block: 'nearest' });
}
