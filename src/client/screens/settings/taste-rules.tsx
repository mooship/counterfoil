import { useSuspenseInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Row, Rows } from '../../components/rows.tsx';
import { ShowMore } from '../../components/show-more.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import {
  activeRulesQuery,
  inactiveRulesQuery,
  type TasteRule,
  useWrite,
} from '../../server/settings.ts';
import { refusalOf } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { EmptyState, StaleNotice } from '../../states/states.tsx';
import { ActionLabel } from './action-label.tsx';
import { pageHeading } from './confirm-sheet.tsx';
import { quoted } from './describe-write.ts';
import { RuleSheet } from './rule-sheet.tsx';
import * as styles from './settings.css.ts';

const headings = { avoid: m.rules_avoid_heading, prefer: m.rules_prefer_heading };

export function TasteRulesScreen() {
  const active = useSuspenseQuery(activeRulesQuery);
  const inactive = useSuspenseInfiniteQuery(inactiveRulesQuery);
  const adding = useSheet('add rule');
  const editing = useSheet('edit rule');
  // Its sheet is not in its row, which can go before the sheet does.
  const [edited, setEdited] = useState<TasteRule>();
  const offList = useRef<HTMLElement>(null);
  const [news, setNews] = useState('');
  const off = inactive.data.pages.flatMap(({ items }) => items);

  function refresh() {
    active.refetch();
    inactive.refetch();
  }

  return (
    <div className={styles.screen}>
      <StaleNotice isStale={active.isRefetchError || inactive.isRefetchError} onRetry={refresh} />
      <p role="status" className={styles.news}>
        {news}
      </p>
      {active.data.length + off.length === 0 ? (
        <EmptyState title={m.rules_empty_title()}>
          <p>{m.rules_empty()}</p>
        </EmptyState>
      ) : (
        <p>{m.rules_intro()}</p>
      )}
      <div className={styles.actions}>
        <Button onClick={() => adding.onOpenChange(true)}>{m.rule_add()}</Button>
        <RuleSheet name="add rule" onDone={setNews} />
        {edited && <RuleSheet name="edit rule" rule={edited} onDone={setNews} />}
      </div>
      {(['avoid', 'prefer'] as const).map((kind) => {
        const rules = active.data.filter((rule) => rule.kind === kind);
        return (
          rules.length > 0 && (
            <section key={kind} className={styles.section}>
              <h2 className={styles.heading}>{headings[kind]()}</h2>
              <Rows>
                {rules.map((rule) => (
                  <ActiveRule
                    key={rule.id}
                    rule={rule}
                    onEdit={() => {
                      setEdited(rule);
                      editing.onOpenChange(true);
                    }}
                  />
                ))}
              </Rows>
            </section>
          )
        );
      })}
      {off.length > 0 && (
        <section className={styles.section} ref={offList}>
          <h2 className={styles.heading}>{m.rules_off_heading()}</h2>
          <Rows>
            {off.map((rule) => (
              <InactiveRule key={rule.id} rule={rule} onDone={setNews} />
            ))}
          </Rows>
          <ShowMore
            list={inactive}
            place={offList}
            label={m.show_earlier()}
            loadingLabel={m.loading()}
          />
        </section>
      )}
    </div>
  );
}

function ActiveRule({ rule, onEdit }: { rule: TasteRule; onEdit: () => void }) {
  return (
    <Row
      name={rule.text}
      headingLevel={3}
      action={
        <Button kind="quiet" onClick={onEdit}>
          <ActionLabel
            short={m.rule_edit()}
            full={m.rule_edit_label({ rule: quoted(rule.text) })}
          />
        </Button>
      }
    />
  );
}

function InactiveRule({ rule, onDone }: { rule: TasteRule; onDone: (news: string) => void }) {
  const { id, kind, text, active } = rule;
  const write = useWrite();
  const { failure, isPending, attempt } = useAttempt();

  function turnOn() {
    attempt(async () => {
      const json = { id, seen: { kind, text, active }, active: true };
      const answer = await write(json, (header) => api['taste-rules'].$post({ json, header }));
      if (!answer.ok) throw refusalOf(answer.error);
      onDone(m.rule_is_on());
      // It has moved to the others, and this row is gone.
      pageHeading()?.focus({ preventScroll: true });
    });
  }

  return (
    <Row
      name={text}
      headingLevel={3}
      action={
        <Button kind="quiet" pending={isPending} onClick={turnOn}>
          <ActionLabel
            short={m.rule_turn_on()}
            full={m.rule_turn_on_label({ rule: quoted(text) })}
          />
        </Button>
      }
    >
      <p role="alert" className={styles.failure}>
        {failure?.message}
      </p>
    </Row>
  );
}
