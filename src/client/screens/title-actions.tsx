import { type RefObject, useState } from 'react';
import type { Status } from '#domain/status.ts';
import { Button } from '../components/button.tsx';
import { useSaved } from '../frame/page-context.ts';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import type { TitleEntry } from '../server/later-queries.ts';
import { isUndecided, refusalOf, useWrite } from '../server/write.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import type { useLogForm } from './log/use-log-form.tsx';
import * as styles from './title.css.ts';

/** A season cannot be finished in one press where the list cannot say which it is. */
const ASKS_THE_FORM = new Set(['seasons_missing', 'seasons_old', 'not_next_season']);

type Press = {
  key: string;
  label: string;
  /** Opens the full form, which is prepared as soon as it looks like being used. */
  opensForm?: boolean;
  run: () => void;
};

/** What is offered after a press, and never asked. */
type Offer = { viewingId: string; season: number } | null;

/** What can have happened since, going by where the title stands. */
export function TitleActions({
  entry: { title, stub, viewings, seasonList, nextSeason },
  log,
  group,
  asksWhy,
  onDropped,
}: {
  entry: TitleEntry;
  log: ReturnType<typeof useLogForm>;
  /** The actions, the first of which is the main one. */
  group: RefObject<HTMLDivElement | null>;
  /** It was just given up, and nothing is said of why. */
  asksWhy: boolean;
  onDropped: (isDropped: boolean) => void;
}) {
  const [offer, setOffer] = useState<Offer>(null);
  /** Why the form opened where one press was meant. */
  const [note, setNote] = useState('');
  /** The season sent and not answered. Another press sends it, whatever has been read since. */
  const [unanswered, setUnanswered] = useState<number | null>(null);
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();
  const titleId = title.id;
  const { name } = title;
  const isSeries = title.kind === 'series';

  const openForm = () => log.open({ mode: 'log', titleId });

  async function keep(status: Status, message: (inputs: { name: string }) => string) {
    const json = { stubs: [{ titleId, status }] };
    const answer = await write(json, (header) => api.stubs.$patch({ json, header }), titleId);
    if (!answer.ok) throw refusalOf(answer.error);
    const writeId = answer.value.items[0]?.writeId;
    say({ message: message({ name }), writeIds: writeId ? [writeId] : [] });
    setOffer(null);
    onDropped(status === 'dropped');
  }

  /** The season that was shown is named, so that asking twice cannot finish the one after. */
  async function finish(season: number) {
    const json = { titleId, seasonNumber: season };
    setUnanswered(season);
    const answer = await write(
      json,
      (header) => api.viewings['finished-season'].$post({ json, header }),
      titleId,
    );
    if (answer.ok || !isUndecided(answer.error)) setUnanswered(null);
    if (!answer.ok) {
      if (!ASKS_THE_FORM.has((answer.error as { code: string }).code)) {
        throw refusalOf(answer.error);
      }
      setNote(m.season_in_form());
      return openForm();
    }
    const { records, writeId, outcome } = answer.value;
    const viewing = records.find((each) => each.entity === 'viewing')?.record;
    const isBefore = outcome === 'already_logged';
    const message = isBefore ? m.said_season_before : m.said_finished_season;
    say({
      message: message({ season: formatNumber(season), name }),
      writeIds: writeId ? [writeId] : [],
    });
    setOffer(viewing && !isBefore ? { viewingId: viewing.id, season } : null);
  }

  const press = (key: string, label: string, run: () => Promise<void>): Press => ({
    key,
    label,
    run: () => {
      setNote('');
      attempt(run);
    },
  });
  const form = (key: string, label: string): Press => ({
    key,
    label,
    opensForm: true,
    run: openForm,
  });
  const becomes = (
    key: string,
    label: string,
    status: Status,
    message: (inputs: { name: string }) => string,
  ) => press(key, label, () => keep(status, message));

  function offered(): Press[] {
    const start = () => becomes('main', m.start_watching(), 'watching', m.said_started);
    switch (stub?.status) {
      case undefined:
        return [
          becomes('main', m.save_for_later(), 'want', m.said_wanted),
          ...(isSeries ? [{ ...start(), key: 'start' }] : []),
          form('seen', m.seen_it()),
        ];
      case 'want':
        return [isSeries ? start() : form('main', m.watched_it())];
      case 'watching': {
        const season = unanswered ?? (seasonList === 'known' ? nextSeason : null);
        const finished = !isSeries
          ? form('main', m.watched_it())
          : season !== null
            ? press('main', m.finished_season({ season: formatNumber(season) }), () =>
                finish(season),
              )
            : seasonList !== 'known'
              ? form('main', m.finished_a_season())
              : form('main', m.log_viewing_of_title());
        return [
          finished,
          becomes('break', m.taking_a_break(), 'paused', m.said_paused),
          becomes('gave-up', m.gave_up(), 'dropped', m.said_dropped),
        ];
      }
      case 'paused':
      case 'dropped':
        return [becomes('main', m.pick_up(), 'watching', m.said_picked_up)];
      case 'watched':
        return isSeries ? [] : [form('main', m.watched_again())];
    }
  }

  const presses = offered();
  if (!presses.some((each) => each.opensForm)) {
    presses.push(form(presses.length === 0 ? 'main' : 'log', m.log_viewing_of_title()));
  }

  /** A button can go with the press on it, and focus then goes to what is now the main action. */
  function keepFocus(node: HTMLDivElement | null) {
    if (!node) return;
    return () => {
      if (!node.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (!node.isConnected) group.current?.querySelector('button')?.focus();
      });
    };
  }

  // Gone with the viewing that it was about, as after Undo, and once something has been said.
  const unsaid =
    offer !== null &&
    viewings.some(
      (each) =>
        each.id === offer.viewingId &&
        each.rating === null &&
        !each.reaction &&
        each.reasons.length === 0,
    )
      ? offer
      : null;

  return (
    <div className={styles.actions}>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would be for the fields of a form. */}
      <div ref={group} role="group" aria-label={m.actions_label()} className={styles.presses}>
        {presses.map(({ key, label, opensForm, run }, at) => (
          <div key={key} ref={keepFocus} className={at === 0 ? styles.action : styles.beside}>
            <Button
              kind={at === 0 ? 'primary' : 'quiet'}
              pending={!opensForm && isPending}
              {...(opensForm && { onPointerEnter: log.prepare, onFocus: log.prepare })}
              // The second of a double press would land on what has taken this one's place.
              onClick={(event) => event.detail < 2 && run()}
            >
              {label}
            </Button>
          </div>
        ))}
      </div>
      <p role="alert" className={styles.problem}>
        {failure?.message}
      </p>
      <p role="status" className={styles.news}>
        {note}
      </p>
      {unsaid && (
        <div ref={keepFocus} className={styles.offer}>
          <Button
            kind="quiet"
            onClick={() =>
              log.open({
                mode: 'edit',
                titleId,
                viewingId: unsaid.viewingId,
                ratesSeason: unsaid.season,
              })
            }
          >
            {m.rate_season({ season: formatNumber(unsaid.season) })}
          </Button>
        </div>
      )}
      {asksWhy && (
        <div ref={keepFocus} className={styles.offer}>
          <Button kind="quiet" onClick={() => log.open({ mode: 'verdict', titleId })}>
            {m.say_why()}
          </Button>
        </div>
      )}
    </div>
  );
}
