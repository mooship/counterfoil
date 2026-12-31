import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { TextField } from '../../components/text-field.tsx';
import { useSaved } from '../../frame/page-context.ts';
import { formatNumber } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { refreshLibrary } from '../../server/after-write.ts';
import { api } from '../../server/api.ts';
import { type TitleEntry, titleQuery } from '../../server/later-queries.ts';
import { isUndecided, useWrite } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Foot, firstField, focusArrived, Unsaved } from './foot.tsx';
import * as styles from './log.css.ts';
import { refused } from './save.ts';
import { useGuard } from './use-guard.ts';

const seenIn = (entry: TitleEntry | undefined) =>
  entry?.stub ? { id: entry.stub.id, version: entry.stub.version } : undefined;

const dateIn = (entry: TitleEntry | undefined, season: number) =>
  entry?.stub?.localSeasonDates?.find((each) => each.season === season)?.date ?? '';

/** The owner's own date for one season, to set, change and clear. */
export function SeasonDateSheet({
  sheet,
  titleId,
  season,
  entry,
  wait,
  returnFocus,
}: {
  sheet: { open: boolean; onOpenChange: (open: boolean) => void };
  titleId: string;
  season: number;
  entry: TitleEntry | undefined;
  /** Said in place of the form while the title is still to be read. */
  wait: ReactNode;
  returnFocus?: (() => HTMLElement | null) | undefined;
}) {
  // Opened from the page of the title, which has read it already.
  const [initial, setInitial] = useState(() => dateIn(entry, season));
  const [date, setDate] = useState(initial);
  const [seen, setSeen] = useState(() => seenIn(entry));
  const [isMissing, setMissing] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  /** Sent and not answered, so that the server may or may not have it. */
  const isUnanswered = useRef(false);
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();
  const name = entry?.title.name ?? '';
  const number = formatNumber(season);

  const guard = useGuard(sheet, date !== initial, () => {
    if (isPending || !isUnanswered.current) return;
    say({ message: m.maybe_season_date({ season: number, name }), writeIds: [] });
    void refreshLibrary(client, titleId);
  });

  async function save(wanted: string | null) {
    if (!seen) return guard.leave();
    const localSeasonDate = { season, date: wanted };
    const json = { stubs: [{ titleId, seen, localSeasonDate }] };
    const answer = await write(json, (header) => api.stubs.$patch({ json, header }), titleId);
    isUnanswered.current = !answer.ok && isUndecided(answer.error);
    if (!answer.ok) {
      // After a change elsewhere: what is there now, under what was typed here.
      if ((answer.error as { code: string }).code === 'conflict') {
        const fresh = await client.fetchQuery({ ...titleQuery(titleId), staleTime: 0 });
        setSeen(seenIn(fresh));
        setInitial(dateIn(fresh, season));
      }
      throw refused(answer.error);
    }
    const writeId = answer.value.items[0]?.writeId;
    const message = wanted === null ? m.said_date_cleared : m.said_date_saved;
    say({ message: message({ season: number, name }), writeIds: writeId ? [writeId] : [] });
    guard.leave();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (date === '') return setMissing(true);
    if (date === initial) return guard.leave();
    attempt(() => save(date));
  }

  return (
    <Sheet
      open={guard.open}
      onOpenChange={guard.onOpenChange}
      title={m.season_date_heading({ season: number })}
      closeLabel={m.close()}
      initialFocus={() => firstField(body.current)}
      {...(returnFocus && { returnFocus })}
    >
      {wait ?? (
        <form className={styles.form} onSubmit={submit} noValidate>
          <div
            ref={(node) => {
              if (node && !body.current) focusArrived(node, false);
              body.current = node;
            }}
            className={styles.fields}
          >
            <TextField
              label={m.season_date_field()}
              description={m.season_date_help()}
              name="local-date"
              type="date"
              value={date}
              error={isMissing && date === '' ? m.season_date_missing() : undefined}
              onValueChange={setDate}
            />
          </div>
          <Foot isPending={isPending} failure={failure?.message}>
            {guard.isAsking ? (
              <Unsaved onKeep={guard.keep} onDiscard={guard.discard} />
            ) : (
              <div className={styles.choices}>
                {initial !== '' && (
                  <Button
                    kind="quiet"
                    pending={isPending}
                    onClick={() => attempt(() => save(null))}
                  >
                    {m.clear_date()}
                  </Button>
                )}
                <Button type="submit" pending={isPending}>
                  {m.save_date()}
                </Button>
              </div>
            )}
          </Foot>
        </form>
      )}
    </Sheet>
  );
}
