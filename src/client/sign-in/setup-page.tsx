import { type FormEvent, useState } from 'react';
import { LONGEST_PASSKEY_NAME } from '#domain/passkey-name.ts';
import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { TextField } from '../components/text-field.tsx';
import { m } from '../paraglide/messages.js';
import * as styles from './page.css.ts';
import { setUp } from './requests.ts';
import { useAttempt } from './use-attempt.ts';

const recoveryGuide = 'https://github.com/mooship/counterfoil/blob/main/docs/recovering-access.md';

/** Checked here as well, because a device asked for a passkey makes one, wanted or not. */
function problemWith(name: string): string | undefined {
  const { length } = name.normalize('NFC').trim();
  if (length === 0) return m.setup_name_missing();
  return length > LONGEST_PASSKEY_NAME
    ? m.setup_name_too_long({ count: LONGEST_PASSKEY_NAME })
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
      <main className={styles.door} data-page>
        <BlankStub
          below={
            <a className={styles.link} href="/">
              {m.setup_to_sign_in()}
            </a>
          }
        >
          {/* The form that had focus is gone, so focus moves to what replaced it. */}
          <h1 className={styles.heading} tabIndex={-1} ref={(heading) => heading?.focus()}>
            {m.setup_done_title()}
          </h1>
          <p>{m.setup_done()}</p>
        </BlankStub>
      </main>
    );
  }

  return (
    <main className={styles.door} data-page>
      <BlankStub
        below={
          <>
            {/* `post`, so that even a form sent without JavaScript never puts the token in the address. */}
            <form className={styles.form} method="post" onSubmit={submit}>
              <TextField
                label={m.setup_token_label()}
                name="token"
                type="password"
                autoComplete="off"
                required
                description={m.setup_token_description()}
              />
              <TextField
                label={m.setup_name_label()}
                name="name"
                autoComplete="off"
                required
                description={m.setup_name_description()}
                error={nameProblem}
              />
              <div className={styles.actions}>
                <Button type="submit" pending={isPending}>
                  {m.setup_add()}
                </Button>
              </div>
            </form>
            <p role="status">{isPending && m.device_prompt()}</p>
            <p role="alert" className={styles.failure}>
              {failure?.message}
            </p>
            {failure?.code === 'setup_refused' && (
              <div className={styles.actions}>
                <a className={styles.link} href="/">
                  {m.setup_to_sign_in()}
                </a>
                <a className={styles.link} href={recoveryGuide}>
                  {m.setup_recover()}
                </a>
              </div>
            )}
          </>
        }
      >
        <h1 className={styles.heading}>{m.setup_title()}</h1>
        <p>{m.setup_intro()}</p>
      </BlankStub>
    </main>
  );
}
