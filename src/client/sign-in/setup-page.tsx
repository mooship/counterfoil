import { type FormEvent, useState } from 'react';
import { Button } from '../components/button.tsx';
import { TextField } from '../components/text-field.tsx';
import * as styles from './page.css.ts';
import { setUp } from './requests.ts';
import { useAttempt } from './use-attempt.ts';

export function SetupPage() {
  const [isDone, setIsDone] = useState(false);
  const { failure, isPending, attempt } = useAttempt();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    attempt(async () => {
      await setUp(String(fields.get('token')).trim(), String(fields.get('name')));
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
        <a className={styles.link} href="/">
          Go to sign in
        </a>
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
        />
        <Button type="submit" pending={isPending}>
          Add passkey
        </Button>
      </form>
      <p role="alert" className={styles.failure}>
        {failure}
      </p>
    </main>
  );
}
