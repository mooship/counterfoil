import { useRef, useState } from 'react';
import { MAX_REACTION_LENGTH } from '#domain/bounds.ts';
import type { Reason } from '#domain/reasons.ts';
import { Button } from '../../components/button.tsx';
import { Pills } from '../../components/pills.tsx';
import { RatingInput } from '../../components/rating-input.tsx';
import { TextArea } from '../../components/text-area.tsx';
import { m } from '../../paraglide/messages.js';
import {
  inOrder,
  kindsFor,
  listOfReasons,
  type ReasonKind,
  reasonKinds,
  reasonName,
} from '../reason-words.ts';
import * as styles from './log.css.ts';

export type Verdict = { rating: number | null; reasons: Reason[]; reaction: string };

const groups: { kind: ReasonKind; label: () => string }[] = [
  { kind: 'praise', label: m.reasons_praise },
  { kind: 'complaint', label: m.reasons_complaint },
];

const isOffered = (rating: number | null) => (code: Reason) =>
  kindsFor(rating).includes(reasonKinds[code]);

/**
 * The rating step: a rating, the reasons that it offers and a note, all of them optional.
 * What is saved already is never taken away without saying.
 */
export function VerdictFields({
  value,
  saved,
  onChange,
}: {
  value: Verdict;
  /** What is saved of this already, if anything is. */
  saved: { rating: number | null; reasons: readonly Reason[] };
  onChange: (change: Partial<Verdict>) => void;
}) {
  const scale = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState<Reason[]>([]);
  const [isNoteOpen, setIsNoteOpen] = useState(value.reaction !== '');
  const wantsFocus = useRef(false);
  // One that arrives from elsewhere is shown, and one that is being erased stays.
  if (!isNoteOpen && value.reaction !== '') setIsNoteOpen(true);

  function rate(rating: number | null) {
    const stays = value.reasons.filter(isOffered(rating));
    // Back at the rating that was saved, what was saved with it is back too.
    const back = rating === saved.rating ? saved.reasons.filter((c) => !isOffered(rating)(c)) : [];
    const reasons = inOrder([...stays, ...back]);
    setGone((before) => inOrder([...before, ...value.reasons.filter((c) => !reasons.includes(c))]));
    onChange({ rating, reasons });
  }

  const shown = inOrder([
    ...(Object.keys(reasonKinds) as Reason[]).filter(isOffered(value.rating)),
    ...value.reasons,
    ...(value.rating === saved.rating ? saved.reasons : []),
  ]);
  const dropped = gone.filter((code) => !shown.includes(code));

  function arrived(node: HTMLDivElement | null) {
    if (!node || !wantsFocus.current) return;
    wantsFocus.current = false;
    node.querySelector('textarea')?.focus();
  }

  return (
    <>
      <div ref={scale} className={styles.rating}>
        <RatingInput
          label={m.rating_field()}
          name="rating"
          value={value.rating}
          onValueChange={rate}
        />
        {value.rating !== null && (
          <div className={styles.clear}>
            <Button
              kind="quiet"
              onClick={() => {
                // The button goes, so the ratings take the focus.
                scale.current?.querySelector('input')?.focus();
                rate(null);
              }}
            >
              {m.no_rating()}
            </Button>
          </div>
        )}
      </div>
      {groups.map(({ kind, label }) => {
        const codes = shown.filter((code) => reasonKinds[code] === kind);
        return (
          codes.length > 0 && (
            <Pills<Reason>
              key={kind}
              label={label()}
              options={codes.map((code) => ({ value: code, label: reasonName(code) }))}
              value={value.reasons}
              onValueChange={(chosen) =>
                // Those of the other group stay as they are.
                onChange({
                  reasons: inOrder([
                    ...value.reasons.filter((code) => reasonKinds[code] !== kind),
                    ...chosen,
                  ]),
                })
              }
            />
          )
        );
      })}
      <p role="status" className={styles.news}>
        {dropped.length > 0 && m.reasons_dropped({ reasons: listOfReasons(dropped) })}
      </p>
      {isNoteOpen ? (
        <div ref={arrived}>
          <TextArea
            label={m.reaction_field()}
            name="reaction"
            maxLength={MAX_REACTION_LENGTH}
            value={value.reaction}
            onValueChange={(reaction) => onChange({ reaction })}
          />
        </div>
      ) : (
        <div className={styles.clear}>
          <Button
            kind="quiet"
            onClick={() => {
              wantsFocus.current = true;
              setIsNoteOpen(true);
            }}
          >
            {m.add_note()}
          </Button>
        </div>
      )}
    </>
  );
}
