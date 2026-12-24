import { useState } from 'react';
import type { Access } from '#domain/access.ts';
import type { Consent } from '#domain/consent.ts';
import { Button } from '../components/button.tsx';
import { Choice } from '../components/choice.tsx';
import * as page from '../sign-in/page.css.ts';
import { proveForApp, signIn } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { leaveWith } from './consent.ts';
import * as styles from './consent-page.css.ts';

export type ConsentPageProps<Kind extends Consent['kind'] = Consent['kind']> = {
  consent: Extract<Consent, { kind: Kind }>;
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
      'It can read everything in your library, and add, change and delete what is there.',
  },
  {
    value: 'read',
    label: 'Read only',
    description: 'It can read everything in your library, and change nothing.',
  },
];

export function ConsentPage(props: ConsentPageProps) {
  const { consent } = props;
  if (consent.kind === 'ask') return <Ask {...props} consent={consent} />;
  if (consent.kind === 'signed_out') return <SignInFirst {...props} />;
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

function SignInFirst({ reload }: Pick<ConsentPageProps, 'reload'>) {
  const { failure, isPending, attempt } = useAttempt();

  return (
    <main className={page.page}>
      <h1 className={page.heading}>Connect an app</h1>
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
  const { clientName, publishedBy, redirectHost, isLocal, wantsToWrite, token } = consent;
  const [access, setAccess] = useState<Access>(wantsToWrite ? 'write' : 'read');
  const { failure, isPending, attempt } = useAttempt();

  const connect = () =>
    attempt(async () => {
      const proof = JSON.stringify(await proveForApp(query, access));
      leaveWith({ query, token, decision: 'connect', access, proof });
      // Never done, so that the button waits until the browser has left.
      await new Promise(() => {});
    });

  return (
    <main className={page.page}>
      <h1 className={page.heading}>Connect an app</h1>
      <p>An app asks to use your library.</p>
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
          <dd className={styles.fact}>{redirectHost}</dd>
        </div>
      </dl>
      <p>
        An app chooses its own name, and nobody has checked it. Connect it only if you have just
        asked it to connect, and you know where the key goes.
      </p>
      {isLocal && (
        <p>
          The key goes to a program on this device, and any program on it could be the one that
          asks.
        </p>
      )}
      {wantsToWrite ? (
        <Choice
          label="What it may do"
          name="access"
          options={choices}
          value={access}
          onValueChange={setAccess}
        />
      ) : (
        <p>It asks to read everything in your library. It cannot change anything.</p>
      )}
      <div className={styles.answers}>
        <Button pending={isPending} onClick={connect}>
          Connect with passkey
        </Button>
        <Button kind="quiet" onClick={() => leaveWith({ query, token, decision: 'cancel' })}>
          Do not connect
        </Button>
      </div>
      <p role="status">{isPending && 'Follow the prompt from your device.'}</p>
      <p role="alert" className={page.failure}>
        {failure?.message}
      </p>
    </main>
  );
}
