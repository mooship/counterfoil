import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Breakable } from '../../components/breakable.tsx';
import { Button } from '../../components/button.tsx';
import { SelectField } from '../../components/select-field.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { api, ask } from '../../server/api.ts';
import { preferencesQuery } from '../../server/settings.ts';
import { refusalOf } from '../../server/write.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Waiting } from '../../states/states.tsx';
import * as styles from './settings.css.ts';
import { nameToday, zoneHere, zonesWith } from './time-zones.ts';

/** As a person would write it. The names themselves are the same in every language. */
const spoken = (zone: string) => zone.replaceAll('_', ' ');

/** What is under the heading of the section, apart from the rest of the page, which works without it. */
export function TimeZone({ onReplaced }: { onReplaced: () => void }) {
  const { data, isError, error, refetch } = useQuery(preferencesQuery);

  return (
    <>
      <p>{m.time_zone_description()}</p>
      {data && <Chosen zone={nameToday(data.timeZone)} onReplaced={onReplaced} />}
      {!data && !isError && (
        <div className={styles.zoneToCome}>
          <Waiting />
        </div>
      )}
      {!data && isError && (
        <div className={styles.answer}>
          <p role="alert">{error.message}</p>
          <Button
            kind="quiet"
            onClick={() => {
              // This button goes while it is asked for again, as one gone by being pressed does.
              onReplaced();
              refetch();
            }}
          >
            {m.try_again()}
          </Button>
        </div>
      )}
    </>
  );
}

function Chosen({ zone, onReplaced }: { zone: string; onReplaced: () => void }) {
  const client = useQueryClient();
  const sheet = useSheet('time-zone');
  const [draft, setDraft] = useState(zone);
  const [news, setNews] = useState('');
  const { failure, isPending, attempt } = useAttempt();
  const here = zoneHere();

  async function save(timeZone: string) {
    setNews('');
    const answer = await ask(api.preferences.$put({ json: { timeZone } }));
    if (!answer.ok) {
      // The only thing sent is a zone that this browser knows, so it is the server that does not.
      if (answer.error.code === 'invalid_input') {
        throw new RequestFailed({ message: m.time_zone_unknown() });
      }
      throw refusalOf(answer.error);
    }
    client.setQueryData(preferencesQuery.queryKey, answer.value);
    // They say which seasons are still to come, which goes by the day it is.
    client.invalidateQueries({ queryKey: ['titles'] });
    setNews(m.saved());
  }

  return (
    <>
      <p className={styles.current}>
        <Breakable>{m.time_zone_now({ zone: spoken(zone) })}</Breakable>
      </p>
      <p role="status" className={styles.news}>
        {news}
      </p>
      {!sheet.open && (
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
      )}
      <div className={styles.actions}>
        {here !== zone && (
          <Button
            kind="quiet"
            pending={isPending}
            onClick={() =>
              attempt(async () => {
                await save(here);
                // This button is gone once it has done its work.
                onReplaced();
              })
            }
          >
            <Breakable>{m.time_zone_use({ zone: spoken(here) })}</Breakable>
          </Button>
        )}
        <Button
          kind="quiet"
          onClick={() => {
            setDraft(zone);
            sheet.onOpenChange(true);
          }}
        >
          {m.time_zone_change()}
        </Button>
      </div>
      <Sheet {...sheet} title={m.time_zone_change()} closeLabel={m.close()}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            attempt(async () => {
              await save(draft);
              sheet.onOpenChange(false);
            });
          }}
        >
          <SelectField
            label={m.time_zone_heading()}
            name="time-zone"
            options={zonesWith(zone, here).map((value) => ({ value, label: spoken(value) }))}
            value={draft}
            onValueChange={setDraft}
          />
          <div className={styles.answer}>
            <p role="status" className={styles.status}>
              {isPending && m.saving()}
            </p>
            <p role="alert" className={styles.failure}>
              {failure?.message}
            </p>
            <Button type="submit" pending={isPending}>
              {m.time_zone_save()}
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
