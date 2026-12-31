import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LONGEST_TASTE_RULE } from '#domain/taste-rule-length.ts';
import { Button } from '../../components/button.tsx';
import { Choice } from '../../components/choice.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { TextField } from '../../components/text-field.tsx';
import { pageHeading } from '../../frame/focus-heading.ts';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import type { TasteRule } from '../../server/settings.ts';
import { refusalOf, useWrite } from '../../server/write.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { quoted } from './describe-write.ts';
import * as styles from './settings.css.ts';

type Fields = Pick<TasteRule, 'kind' | 'text' | 'active'>;
type RuleSheetProps = {
  /** The sheet's own in the history. */
  name: string;
  /** Left out for a new one. */
  rule?: TasteRule;
  /** Told what to say on the page once it is done. */
  onDone: (news: string) => void;
};

function problemWithText(text: string): string | undefined {
  const { length } = text.normalize('NFC').trim();
  if (length === 0) return m.rule_text_missing();
  return length > LONGEST_TASTE_RULE
    ? m.rule_text_too_long({ count: LONGEST_TASTE_RULE })
    : undefined;
}

/** To write a rule, or to change one or turn it off. */
export function RuleSheet({ name, rule, onDone }: RuleSheetProps) {
  const sheet = useSheet(name);
  const isDone = useRef(false);

  // Closed without saving the next time, focus goes back to the button.
  useEffect(() => {
    if (sheet.open) isDone.current = false;
  }, [sheet.open]);

  return (
    <Sheet
      {...sheet}
      title={rule ? m.rule_edit_title() : m.rule_add()}
      closeLabel={m.close()}
      // A rule that changed may have moved, with the button that opened this.
      returnFocus={() => (isDone.current ? pageHeading() : null)}
    >
      {/* Made afresh each time it opens, with the rule as it then is. */}
      <RuleForm
        rule={rule}
        onDone={(news) => {
          isDone.current = true;
          sheet.onOpenChange(false);
          onDone(news);
        }}
      />
    </Sheet>
  );
}

function RuleForm({
  rule,
  onDone,
}: {
  rule: TasteRule | undefined;
  onDone: RuleSheetProps['onDone'];
}) {
  const [kind, setKind] = useState<Fields['kind'] | null>(rule?.kind ?? null);
  const [text, setText] = useState(rule?.text ?? '');
  // As the owner saw it, which is not what a refresh behind the sheet has made of it since.
  const [seen, setSeen] = useState<Fields | undefined>(
    rule && { kind: rule.kind, text: rule.text, active: rule.active },
  );
  const [isKindMissing, setIsKindMissing] = useState(false);
  const [textProblem, setTextProblem] = useState<string>();
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();

  function send(changed: Partial<Fields>, news: string) {
    attempt(async () => {
      const json = rule ? { id: rule.id, ...(seen && { seen }), ...changed } : changed;
      const answer = await write(json, (header) => api['taste-rules'].$post({ json, header }));
      if (answer.ok) return onDone(news);
      const { error } = answer;
      const now = 'current' in error ? error.current[0] : undefined;
      if (error.code === 'conflict' && now?.entity === 'taste_rule') {
        const { kind: kindNow, text: textNow, active } = now.record;
        setSeen({ kind: kindNow, text: textNow, active });
        throw new RequestFailed({ message: m.rule_changed_meanwhile({ rule: quoted(textNow) }) });
      }
      throw refusalOf(error);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const problem = problemWithText(text);
    setIsKindMissing(kind === null);
    setTextProblem(problem);
    if (kind === null) form.querySelector<HTMLElement>('input[type="radio"]')?.focus();
    else if (problem) form.querySelector<HTMLInputElement>('[name="text"]')?.focus();
    else send({ kind, text }, m.rule_saved());
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <Choice
        label={m.rule_kind_label()}
        name="kind"
        options={[
          { value: 'avoid', label: m.rule_kind_avoid() },
          { value: 'prefer', label: m.rule_kind_prefer() },
        ]}
        value={kind}
        onValueChange={(chosen) => {
          setKind(chosen);
          setIsKindMissing(false);
        }}
        error={isKindMissing ? m.rule_kind_missing() : undefined}
      />
      <TextField
        label={m.rule_text_label()}
        name="text"
        autoComplete="off"
        description={m.rule_text_description()}
        value={text}
        onValueChange={setText}
        error={textProblem}
      />
      <div className={styles.answer}>
        <p role="status" className={styles.status}>
          {isPending && m.saving()}
        </p>
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
        <div className={styles.actions}>
          <Button type="submit" pending={isPending}>
            {m.rule_save()}
          </Button>
          {rule && (
            <Button
              kind="quiet"
              pending={isPending}
              onClick={() => send({ active: false }, m.rule_is_off())}
            >
              {m.rule_turn_off()}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
