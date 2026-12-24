import { type FormEvent, useState } from 'react';
import { LONGEST_PASSKEY_NAME } from '#domain/passkey-name.ts';
import { Button } from '../components/button.tsx';
import { TextField } from '../components/text-field.tsx';
import * as styles from './page.css.ts';
import { setUp } from './requests.ts';
import { useAttempt } from './use-attempt.ts';

const recoveryGuide = 'https://github.com/mooship/counterfoil/blob/main/docs/recovering-access.md';

/** Checked here as well, because a device asked for a passkey makes one, wanted or not. */
function problemWith(name: string): string | undefined {
  const { length } = name.normalize('NFC').trim();
  if (length === 0) return 'Give the passkey a name.';
  return length > LONGEST_PASSKEY_NAME
    ? `Use ${LONGEST_PASSKEY_NAME} characters or fewer.`
    : undefined;
}

export function SetupPage() {
  const [isDone, setIsDone] = useState(false);
  const [nameProblem, setNameProblem] = useState<string>();
  const { failure, isPending, attempt } = useAttempt();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get('name'));
    const problem = problemWith(name);
    setNameProblem(problem);
    if (problem) {
      form.querySelector<HTMLInputElement>('[name="name"]')?.focus();
      return;
    }
    attempt(async () => {
      await setUp(String(fields.get('token')).trim(), name);
      setIsDone(true);
    });
  }

  if (isDone) {
    return (
      <main className={styles.page}>
        {/* The form that had focus is gone, so focus moves to what replaced it. */}
        <h1 className={styles.heading} tabIndex={-1} ref={(heading) => heading?.focus()}>
          Your passkey is ready
        </h1>
        <p>Setup is now closed. Use the passkey to sign in.</p>
        <div className={styles.actions}>
          <a className={styles.link} href="/">
            Go to sign in
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <h1 className={styles.heading}>Set up Counterfoil</h1>
      <p>Add the first passkey for this instance, or a new one after losing the others.</p>
      {/* `post`, so that even a form sent without JavaScript never puts the token in the address. */}
      <form className={styles.form} method="post" onSubmit={submit}>
        <TextField
          label="Setup token"
          name="token"
          type="password"
          autoComplete="off"
          required
          description="The SETUP_TOKEN that you gave this instance."
        />
        <TextField
          label="Name for this passkey"
          name="name"
          autoComplete="off"
          required
          description="So that you can tell it from others, such as “My phone”."
          error={nameProblem}
        />
        <div className={styles.actions}>
          <Button type="submit" pending={isPending}>
            Add passkey
          </Button>
        </div>
      </form>
      <p role="status">{isPending && 'Follow the prompt from your device.'}</p>
      <p role="alert" className={styles.failure}>
        {failure?.message}
      </p>
      {failure?.code === 'setup_refused' && (
        <div className={styles.actions}>
          <a className={styles.link} href="/">
            Go to sign in
          </a>
          <a className={styles.link} href={recoveryGuide}>
            How to recover access
          </a>
        </div>
      )}
    </main>
  );
}
