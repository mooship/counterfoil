import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { RowLinkWords, Rows, rowLink } from '../../components/rows.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { useFetched } from '../../frame/use-fetched.ts';
import { useSheet } from '../../frame/use-sheet.ts';
import { queueNow, readHeld, useIsKept, useQueue } from '../../offline/queue.ts';
import { unsentWords } from '../../offline/unsent.ts';
import { m } from '../../paraglide/messages.js';
import { signOut } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Waiting } from '../../states/states.tsx';
import { chooseTheme, readTheme, type ThemeChoice, themeChoices } from '../../theme/theme.ts';
import { ConfirmSheet } from './confirm-sheet.tsx';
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
  { to: '/settings/about', name: m.about_title, detail: m.about_detail },
];

export function SettingsScreen() {
  const [theme, setTheme] = useState(readTheme);
  const client = useQueryClient();
  const { failure, isPending, attempt } = useAttempt();
  const unsent = useQueue().length;
  const isKept = useIsKept();
  const warning = useSheet('unsent');

  // Fetched when this page is first shown, and the other pages of Settings with it. The steps
  // to install, under the time zone, come along to keep them out of the first load.
  const timeZone = useFetched(true, loadTimeZone);
  const timeZoneHeading = useRef<HTMLHeadingElement>(null);

  function choose(choice: ThemeChoice) {
    chooseTheme(choice);
    setTheme(choice);
  }

  const leave = () => leaveHere(client, signOut);

  /** Looks at the device first, as what waits there may not have been read. */
  async function askToLeave() {
    const isRead = await readHeld();
    if (isRead && queueNow().length === 0) return leave();
    warning.onOpenChange(true);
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
        <li>
          {/* Not one of the router's: the Worker writes this page. */}
          <a href="/privacy" className={rowLink}>
            <RowLinkWords name={m.privacy()} detail={m.privacy_detail()} />
          </a>
        </li>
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
          <div className={styles.zonePartToCome}>
            <Waiting />
          </div>
        )}
      </section>
      {timeZone.value && <timeZone.value.InstallSteps />}
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.account_heading()}</h2>
        <p>{m.account_description()}</p>
        <div className={styles.actions}>
          <Button kind="quiet" pending={isPending} onClick={() => attempt(askToLeave)}>
            {m.sign_out()}
          </Button>
        </div>
        <p role="status" className={styles.status}>
          {isPending && m.signing_out()}
        </p>
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
        <ConfirmSheet
          name="unsent"
          title={m.unsent_title()}
          action={m.unsent_sign_out()}
          pending={m.signing_out()}
          onConfirm={leave}
        >
          <p>{unsentWords(unsent, isKept)}</p>
        </ConfirmSheet>
      </section>
    </div>
  );
}
