import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { RowLinkWords, Rows, rowLink } from '../../components/rows.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { settingsScreens } from '../../frame/settings-pages.ts';
import { whenIdle } from '../../frame/when-idle.ts';
import { m } from '../../paraglide/messages.js';
import { signOut } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { chooseTheme, readTheme, type ThemeChoice, themeChoices } from '../../theme/theme.ts';
import { leaveHere } from './leave.ts';
import * as styles from './settings.css.ts';
import { TimeZone } from './time-zone.tsx';

const themeLabels = { system: m.theme_system, light: m.theme_light, dark: m.theme_dark };

const sections = [
  { to: '/settings/taste-rules', name: m.taste_rules_title, detail: m.taste_rules_detail },
  { to: '/settings/activity', name: m.activity_title, detail: m.activity_detail },
  { to: '/settings/apps', name: m.apps_title, detail: m.apps_detail },
  { to: '/settings/passkeys', name: m.passkeys_title, detail: m.passkeys_detail },
  { to: '/settings/about', name: m.about_title, detail: m.about_detail },
];

export function SettingsScreen() {
  const [theme, setTheme] = useState(readTheme);
  const client = useQueryClient();
  const { failure, isPending, attempt } = useAttempt();

  useEffect(
    () =>
      whenIdle(() => {
        // A failure here is met, and said, when one of them is opened.
        settingsScreens().catch(() => {});
      }),
    [],
  );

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
      <TimeZone />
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
    </div>
  );
}
