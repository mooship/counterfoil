import { useRef, useState } from 'react';
import type { Access } from '#domain/access.ts';
import { Button } from '../components/button.tsx';
import { Choice } from '../components/choice.tsx';
import { m } from '../paraglide/messages.js';
import { fetchWithSession } from '../server/session.ts';
import * as page from '../sign-in/page.css.ts';
import { proveForApp, signIn } from '../sign-in/passkeys.ts';
import { RequestFailed } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { type ConsentView, leaveWith } from './consent.ts';
import * as styles from './consent-page.css.ts';

/** Asked before the browser leaves to turn an app down, because offline it would end on a page of its own. */
async function checkConnection(): Promise<void> {
  // Any answer will do. A slow database makes this address answer 503, with the server in reach.
  await fetchWithSession('/health').catch(() => {
    throw new RequestFailed({ message: m.failure_not_connected() });
  });
}

export type ConsentPageProps<Kind extends ConsentView['kind'] = ConsentView['kind']> = {
  consent: Extract<ConsentView, { kind: Kind }>;
  /** What the app asked for, as it stands in this page's own address. */
  query: string;
  /** Asks for this same address again. */
  reload: () => void;
};

const choices = (): { value: Access; label: string; description: string }[] => [
  { value: 'write', label: m.consent_write_label(), description: m.consent_write_description() },
  { value: 'read', label: m.consent_read_label(), description: m.consent_read_description() },
];

export function ConsentPage(props: ConsentPageProps) {
  const { consent } = props;
  if (consent.kind === 'ask') return <Ask {...props} consent={consent} />;
  if (consent.kind === 'signed_out') return <SignInFirst {...props} consent={consent} />;
  if (consent.kind === 'answered') {
    return (
      <main className={page.page}>
        <h1 className={page.heading}>{m.consent_answered_title()}</h1>
        <p>{m.consent_answered()}</p>
      </main>
    );
  }
  return (
    <main className={page.page}>
      <h1 className={page.heading}>{m.consent_problem_title()}</h1>
      <p>{consent.message}</p>
      {consent.retry && (
        <div className={page.actions}>
          <a className={page.link} href={consent.retry}>
            {m.try_again()}
          </a>
        </div>
      )}
    </main>
  );
}

function SignInFirst({ consent, reload }: ConsentPageProps<'signed_out'>) {
  const { failure, isPending, attempt } = useAttempt();

  return (
    <main className={page.page}>
      <h1 className={styles.heading}>{m.consent_title({ instance: consent.instanceName })}</h1>
      <p>{m.consent_sign_in_first()}</p>
      <div className={page.actions}>
        <Button pending={isPending} onClick={() => attempt(() => signIn().then(reload))}>
          {m.sign_in()}
        </Button>
      </div>
      <p role="status">{isPending && m.device_prompt()}</p>
      <p role="alert" className={page.failure}>
        {failure?.message}
      </p>
    </main>
  );
}

function Ask({ consent, query }: ConsentPageProps<'ask'>) {
  const { instanceName, clientName, publishedBy, redirectHost, isLocal, wantsToWrite, token } =
    consent;
  const [access, setAccess] = useState<Access | null>(wantsToWrite ? null : 'read');
  const [isMissing, setIsMissing] = useState(false);
  const [pending, setPending] = useState('');
  const choice = useRef<HTMLDivElement>(null);
  const { failure, isPending, attempt } = useAttempt();

  function leave(fields: Record<string, string>): Promise<never> {
    leaveWith({ ...fields, query, token });
    // Never done, so that the buttons wait until the browser has left.
    return new Promise(() => {});
  }

  function connect() {
    if (access === null) {
      setIsMissing(true);
      choice.current?.querySelector('input')?.focus();
      return;
    }
    setPending(m.device_prompt());
    attempt(async () => {
      const proof = JSON.stringify(await proveForApp(query, access));
      await leave({ decision: 'connect', access, proof });
    });
  }

  function decline() {
    setPending(m.consent_telling());
    attempt(async () => {
      await checkConnection();
      await leave({ decision: 'cancel' });
    });
  }

  return (
    <main className={page.page}>
      <h1 className={styles.heading}>{m.consent_title({ instance: instanceName })}</h1>
      <dl className={styles.facts}>
        <div>
          <dt className={styles.term}>{m.consent_calls_itself()}</dt>
          <dd className={styles.fact}>
            {/* Apart from the text around it, which a name that runs right to left would reorder. */}
            <bdi>{clientName}</bdi>
          </dd>
        </div>
        <div>
          <dt className={styles.term}>{m.consent_published_by()}</dt>
          <dd className={styles.fact}>{publishedBy ?? m.consent_nobody()}</dd>
        </div>
        <div>
          <dt className={styles.term}>{m.consent_key_goes_to()}</dt>
          {isLocal && <dd className={styles.fact}>{m.consent_local_program()}</dd>}
          <dd className={isLocal ? styles.address : styles.fact}>{redirectHost}</dd>
        </div>
      </dl>
      <p>{isLocal ? m.consent_unchecked_local() : m.consent_unchecked()}</p>
      <p className={styles.warning}>{m.consent_warning()}</p>
      {wantsToWrite ? (
        <div ref={choice}>
          <Choice
            label={m.consent_access_label()}
            name="access"
            options={choices()}
            value={access}
            onValueChange={(chosen) => {
              setAccess(chosen);
              setIsMissing(false);
            }}
            error={isMissing ? m.consent_access_missing() : undefined}
          />
        </div>
      ) : (
        <p>{m.consent_read_only()}</p>
      )}
      <p>{m.consent_lasts()}</p>
      <div>
        {/* Before the buttons, so that it is not below the bottom of the screen. */}
        <p role="status" className={styles.news}>
          {isPending && pending}
        </p>
        <p role="alert" className={styles.failure}>
          {failure?.message}
        </p>
        <div className={styles.answers}>
          <Button pending={isPending} onClick={connect}>
            {m.consent_connect()}
          </Button>
          <Button kind="quiet" pending={isPending} onClick={decline}>
            {m.consent_decline()}
          </Button>
        </div>
      </div>
    </main>
  );
}
