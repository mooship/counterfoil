import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../components/button.tsx';
import { Choice } from '../components/choice.tsx';
import { m } from '../paraglide/messages.js';
import { leaveSession } from '../server/queries.ts';
import { announceSignOut } from '../server/sign-out-channel.ts';
import { signOut } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { chooseTheme, readTheme, type ThemeChoice, themeChoices } from '../theme/theme.ts';
import * as styles from './screens.css.ts';

const themeLabels = { system: m.theme_system, light: m.theme_light, dark: m.theme_dark };

export function SettingsScreen() {
  const [theme, setTheme] = useState(readTheme);
  const client = useQueryClient();
  const { failure, isPending, attempt } = useAttempt();

  function choose(choice: ThemeChoice) {
    chooseTheme(choice);
    setTheme(choice);
  }

  function leave() {
    attempt(async () => {
      await signOut();
      leaveSession(client);
      announceSignOut();
    });
  }

  return (
    <div className={styles.settings}>
      <Choice
        label={m.theme_label()}
        name="theme"
        options={themeChoices.map((value) => ({
          value,
          label: themeLabels[value](),
        }))}
        value={theme}
        onValueChange={choose}
      />
      <section className={styles.section}>
        <h2 className={styles.sectionHeading}>{m.account_heading()}</h2>
        <p>{m.account_description()}</p>
        <Button kind="quiet" pending={isPending} onClick={leave}>
          {m.sign_out()}
        </Button>
        <p role="status">{isPending && m.signing_out()}</p>
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
      </section>
    </div>
  );
}
