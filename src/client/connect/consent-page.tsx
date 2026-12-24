import { useRef, useState } from 'react';
import type { Access } from '#domain/access.ts';
import { Button } from '../components/button.tsx';
import { Choice } from '../components/choice.tsx';
import * as page from '../sign-in/page.css.ts';
import { checkConnection, proveForApp, signIn } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { type ConsentView, leaveWith } from './consent.ts';
import * as styles from './consent-page.css.ts';

export type ConsentPageProps<Kind extends ConsentView['kind'] = ConsentView['kind']> = {
  consent: Extract<ConsentView, { kind: Kind }>;
  /** What the app asked for, as it stands in this page's own address. */
  query: string;
  /** Asks for this same address again. */
  reload: () => void;
};

const choices: { value: Access; label: string; description: string }[] = [
  {
    value: 'write',
    label: 'Read and change',
    description:
      'It sees every title, rating, date and note in your library, and can add, change and delete them.',
  },
  {
    value: 'read',
    label: 'Read only',
    description:
      'It sees every title, rating, date and note in your library, and can change nothing.',
  },
];

export function ConsentPage(props: ConsentPageProps) {
  const { consent } = props;
  if (consent.kind === 'ask') return <Ask {...props} consent={consent} />;
  if (consent.kind === 'signed_out') return <SignInFirst {...props} consent={consent} />;
  if (consent.kind === 'answered') {
    return (
      <main className={page.page}>
        <h1 className={page.heading}>You have already answered this</h1>
        <p>
          If the app says that it is connected, there is nothing more to do. If not, ask it to
          connect again.
        </p>
      </main>
    );
  }
  return (
    <main className={page.page}>
      <h1 className={page.heading}>The app was not connected</h1>
      <p>{consent.message}</p>
      {consent.retry && (
        <div className={page.actions}>
          <a className={page.link} href={consent.retry}>
            Try again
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
      <h1 className={styles.heading}>Connect an app to {consent.instanceName}</h1>
      <p>An app asks to use your library. Sign in to see which one.</p>
      <div className={page.actions}>
        <Button pending={isPending} onClick={() => attempt(() => signIn().then(reload))}>
          Sign in
        </Button>
      </div>
      <p role="status">{isPending && 'Follow the prompt from your device.'}</p>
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
      choice.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
      return;
    }
    setPending('Follow the prompt from your device.');
    attempt(async () => {
      const proof = JSON.stringify(await proveForApp(query, access));
      await leave({ decision: 'connect', access, proof });
    });
  }

  function decline() {
    setPending('Telling the app.');
    attempt(async () => {
      await checkConnection();
      await leave({ decision: 'cancel' });
    });
  }

  return (
    <main className={page.page}>
      <h1 className={styles.heading}>Connect an app to {instanceName}</h1>
      <dl className={styles.facts}>
        <div>
          <dt className={styles.term}>It calls itself</dt>
          <dd className={styles.fact}>
            {/* Apart from the text around it, which a name that runs right to left would reorder. */}
            <bdi>{clientName}</bdi>
          </dd>
        </div>
        <div>
          <dt className={styles.term}>Its details are published by</dt>
          <dd className={styles.fact}>{publishedBy ?? 'Nobody. It registered itself.'}</dd>
        </div>
        <div>
          <dt className={styles.term}>The key to your library goes to</dt>
          {isLocal && <dd className={styles.fact}>A program on this device</dd>}
          <dd className={isLocal ? styles.address : styles.fact}>{redirectHost}</dd>
        </div>
      </dl>
      <p>
        An app chooses its own name, and nobody has checked it.
        {isLocal && ' Any program on your device could be the one that asks.'} Connect it only if
        you have just started this yourself, in that app.
      </p>
      <p className={styles.warning}>
        Never connect from a link that someone sent you. It could open your library to them.
      </p>
      {wantsToWrite ? (
        <div ref={choice}>
          <Choice
            label="What it may do"
            name="access"
            options={choices}
            value={access}
            onValueChange={(chosen) => {
              setAccess(chosen);
              setIsMissing(false);
            }}
            error={isMissing ? 'Choose what the app may do.' : undefined}
          />
        </div>
      ) : (
        <p>
          It asks to see every title, rating, date and note in your library. It cannot change
          anything.
        </p>
      )}
      <p>It stays connected until it has not been used for about 30 days.</p>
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
            Connect with passkey
          </Button>
          <Button kind="quiet" pending={isPending} onClick={decline}>
            Do not connect
          </Button>
        </div>
      </div>
    </main>
  );
}
