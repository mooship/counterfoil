import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Breakable } from '../../components/breakable.tsx';
import { Button } from '../../components/button.tsx';
import { Detail, Row, Rows } from '../../components/rows.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { formatDay, formatTime, formatWhen } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { appsQuery } from '../../server/settings.ts';
import { disconnectApp } from '../../sign-in/owner-requests.ts';
import { EmptyState, StaleNotice } from '../../states/states.tsx';
import { ActionLabel } from './action-label.tsx';
import { ConfirmSheet } from './confirm-sheet.tsx';
import { quoted } from './describe-write.ts';
import * as styles from './settings.css.ts';

type App = Awaited<ReturnType<NonNullable<typeof appsQuery.queryFn>>>[number];

export function AppsScreen() {
  const client = useQueryClient();
  const { data: apps, isRefetchError, refetch } = useSuspenseQuery(appsQuery);
  const [news, setNews] = useState('');

  async function disconnect({ id, clientName }: App, sent: () => void) {
    sent();
    await disconnectApp(id);
    setNews(m.app_disconnected({ app: quoted(clientName) }));
    // Not waited for: it is done, whether or not the list can be read again.
    client.invalidateQueries({ queryKey: appsQuery.queryKey });
  }

  return (
    <div className={styles.screen}>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      <p role="status" className={styles.news}>
        {news}
      </p>
      {apps.length === 0 ? (
        <EmptyState title={m.apps_empty_title()}>
          <p>{m.apps_empty()}</p>
        </EmptyState>
      ) : (
        <section className={styles.section}>
          <h2 className={styles.heading}>{m.apps_connected_heading()}</h2>
          <Rows>
            {apps.map((app) => (
              <ConnectedApp key={app.id} app={app} onDisconnect={(sent) => disconnect(app, sent)} />
            ))}
          </Rows>
          <p className={styles.quiet}>{m.apps_unchecked()}</p>
        </section>
      )}
      <ConnectClaude />
    </div>
  );
}

function ConnectedApp({
  app,
  onDisconnect,
}: {
  app: App;
  onDisconnect: (sent: () => void) => Promise<void>;
}) {
  const { id, clientName, redirectHost, scopes, connectedAt, lastUsedAt, expiresAt } = app;
  const sheetName = `disconnect ${id}`;
  const sheet = useSheet(sheetName);
  const name = quoted(clientName);

  return (
    <Row
      name={name}
      headingLevel={3}
      action={
        <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
          <ActionLabel short={m.app_disconnect()} full={m.app_disconnect_label({ app: name })} />
        </Button>
      }
    >
      <p>
        <Breakable>{m.app_address({ address: redirectHost })}</Breakable>
      </p>
      <Detail>{scopes.includes('library:write') ? m.app_writes() : m.app_reads()}</Detail>
      {connectedAt === null ? (
        <p>
          <strong>{m.app_waiting({ time: formatTime(new Date(expiresAt)) })}</strong>
        </p>
      ) : (
        <Detail>
          {lastUsedAt === null
            ? m.app_dates_unused({ connected: formatDay(connectedAt) })
            : m.app_dates({ connected: formatDay(connectedAt), used: formatWhen(lastUsedAt) })}
        </Detail>
      )}
      <ConfirmSheet
        name={sheetName}
        title={m.app_disconnect_title({ app: name })}
        action={m.app_disconnect()}
        pending={m.app_disconnecting()}
        onConfirm={onDisconnect}
      >
        <p>{m.app_disconnect_what()}</p>
      </ConfirmSheet>
    </Row>
  );
}

function ConnectClaude() {
  const address = `${location.origin}/mcp`;
  const [news, setNews] = useState('');

  async function copy() {
    setNews('');
    try {
      await navigator.clipboard.writeText(address);
      setNews(m.copied());
    } catch {
      setNews(m.copy_failed());
    }
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{m.apps_steps_heading()}</h2>
      <ol className={styles.steps}>
        <li>{m.apps_step_open()}</li>
        <li>
          {m.apps_step_add()}
          <code className={styles.address}>
            <Breakable>{address}</Breakable>
          </code>
          <div className={styles.beside}>
            <Button kind="quiet" onClick={copy}>
              {m.copy_address()}
            </Button>
            <p role="status" className={styles.status}>
              {news}
            </p>
          </div>
        </li>
        <li>{m.apps_step_allow()}</li>
      </ol>
      <p className={styles.quiet}>{m.apps_steps_others()}</p>
    </section>
  );
}
