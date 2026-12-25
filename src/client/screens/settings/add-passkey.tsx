import { type FormEvent, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { TextField } from '../../components/text-field.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { addPasskey, confirmAddition } from '../../sign-in/owner-requests.ts';
import { problemWithName } from '../../sign-in/passkey-name.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import * as styles from './settings.css.ts';

type Confirmed = Awaited<ReturnType<typeof confirmAddition>>;

/**
 * Two presses, as the device asks twice, and some browsers show such a prompt only in answer
 * to a press.
 */
export function AddPasskey({ onAdded }: { onAdded: (name: string) => void }) {
  const sheet = useSheet('add-passkey');
  const [confirmed, setConfirmed] = useState<Confirmed>();
  const [name, setName] = useState('');
  const [nameProblem, setNameProblem] = useState<string>();
  const { failure, isPending, attempt } = useAttempt();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = problemWithName(name);
    setNameProblem(problem);
    if (problem) {
      event.currentTarget.querySelector<HTMLInputElement>('[name="name"]')?.focus();
      return;
    }
    attempt(async () => {
      if (!confirmed) {
        setConfirmed(await confirmAddition());
        return;
      }
      try {
        await addPasskey(name, confirmed);
      } catch (error) {
        // What was confirmed may have been used up, so it begins again.
        setConfirmed(undefined);
        throw error;
      }
      sheet.onOpenChange(false);
      onAdded(name.trim());
    });
  }

  return (
    <div className={styles.actions}>
      <Button
        kind="quiet"
        onClick={() => {
          setConfirmed(undefined);
          setNameProblem(undefined);
          setName('');
          sheet.onOpenChange(true);
        }}
      >
        {m.passkey_add()}
      </Button>
      <Sheet {...sheet} title={m.passkey_add()} closeLabel={m.close()}>
        <form className={styles.form} onSubmit={submit}>
          <p>{m.passkey_add_intro()}</p>
          <TextField
            label={m.setup_name_label()}
            name="name"
            autoComplete="off"
            description={m.setup_name_description()}
            value={name}
            onValueChange={setName}
            error={nameProblem}
          />
          <div className={styles.answer}>
            <p role="status" className={styles.status}>
              {isPending && m.device_prompt()}
              {!isPending && confirmed && m.passkey_add_ready()}
            </p>
            <p role="alert" className={styles.failure}>
              {failure?.message}
            </p>
            <Button type="submit" pending={isPending}>
              {confirmed ? m.passkey_make() : m.passkey_confirm()}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
}
