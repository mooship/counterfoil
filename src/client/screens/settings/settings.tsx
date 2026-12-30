import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { RowLinkWords, Rows, rowLink } from '../../components/rows.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { useFetched } from '../../frame/use-fetched.ts';
import { m } from '../../paraglide/messages.js';
import { preferencesQuery } from '../../server/settings.ts';
import { signOut } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Waiting } from '../../states/states.tsx';
import { chooseTheme, readTheme, type ThemeChoice, themeChoices } from '../../theme/theme.ts';
import { leaveHere } from './leave.ts';
import { loadTimeZone } from './load-time-zone.ts';
import * as styles from './settings.css.ts';

// For the routes of the pages under this one, which reach them by way of this file.
export { loadScreens } from './load-time-zone.ts';

const themeLabels = { system: m.theme_system, light: m.theme_light, dark: m.theme_dark };

const sections = [
  { to: '/settings/taste-rules', name: m.taste_rules_title, detail: m.taste_rules_detail },
  { to: '/settings/activity', name: m.activity_title, detail: m.activity_detail },
  { to: '/settings/apps', name: m.apps_title, detail: m.apps_detail },
  { to: '/settings/passkeys', name: m.passkeys_title, detail: m.passkeys_detail },
  { to: '/settings/export', name: m.export_title, detail: m.export_detail },
  { to: '/settings/import', name: m.import_title, detail: m.import_detail },
  { to: '/settings/about', name: m.about_title, detail: m.about_detail },
  { to: '/settings/delete', name: m.delete_title, detail: m.delete_detail },
];

export function SettingsScreen() {
  const [theme, setTheme] = useState(readTheme);
  const client = useQueryClient();
  const { failure, isPending, attempt } = useAttempt();

  // Fetched when this page is first shown, and the other pages of Settings with it. How to
  // install, under the time zone, comes along to keep it out of the first load.
  const timeZone = useFetched(true, loadTimeZone);
  const timeZoneHeading = useRef<HTMLHeadingElement>(null);
  const isBelowHeld = useHeld(timeZone.value === undefined, timeZone.hasFailed);

  function choose(choice: ThemeChoice) {
    chooseTheme(choice);
    setTheme(choice);
  }

  function leave() {
    attempt(async () => {
      await signOut();
      leaveHere(client);
    });
  }

  return (
    <div className={styles.screen}>
      <Rows>
        {sections.map(({ to, name, detail }) => (
          <li key={to}>
            <Link to={to} className={rowLink}>
              <RowLinkWords name={name()} detail={detail()} />
            </Link>
          </li>
        ))}
      </Rows>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.theme_label()}</h2>
        <Segmented
          label={m.theme_label()}
          labelHidden
          name="theme"
          options={themeChoices.map((value) => ({ value, label: themeLabels[value]() }))}
          value={theme}
          onValueChange={choose}
        />
      </section>
      {/* One section and one heading throughout, so that focus has somewhere to stay. */}
      <section className={styles.section}>
        <h2 className={styles.heading} ref={timeZoneHeading} tabIndex={-1}>
          {m.time_zone_heading()}
        </h2>
        {timeZone.value ? (
          <timeZone.value.TimeZone onReplaced={() => timeZoneHeading.current?.focus()} />
        ) : timeZone.hasFailed ? (
          <div className={styles.answer}>
            <p role="alert">{m.time_zone_failed()}</p>
            <Button
              kind="quiet"
              onClick={() => {
                timeZoneHeading.current?.focus();
                timeZone.retry();
              }}
            >
              {timeZone.retryLabel}
            </Button>
          </div>
        ) : (
          <Waiting />
        )}
      </section>
      {!isBelowHeld && (
        <>
          {timeZone.value && <timeZone.value.InstallApp />}
          {timeZone.value && <timeZone.value.Backups />}
          <section className={styles.section}>
            <h2 className={styles.heading}>{m.account_heading()}</h2>
            <p>{m.account_description()}</p>
            <div className={styles.actions}>
              <Button kind="quiet" pending={isPending} onClick={leave}>
                {m.sign_out()}
              </Button>
            </div>
            <p role="status" className={styles.status}>
              {isPending && m.signing_out()}
            </p>
            <p role="alert" className={styles.failure}>
              {failure?.message}
            </p>
          </section>
        </>
      )}
    </div>
  );
}

/**
 * How high the time zone is depends on the answer: what it says, and whether another is offered.
 * What is under it waits for that the first time, and so never moves. Without the code, or without
 * a network, there is no answer to wait for.
 */
function useHeld(isAwaitingCode: boolean, hasNoCode: boolean): boolean {
  const { isPending, fetchStatus } = useQuery(preferencesQuery);
  const isAwaited = !hasNoCode && (isAwaitingCode || (isPending && fetchStatus !== 'paused'));
  const [isOver, setOver] = useState(!isAwaited);
  // Once shown it stays, as when the answer is asked for again.
  if (!isOver && !isAwaited) setOver(true);
  return !isOver;
}
