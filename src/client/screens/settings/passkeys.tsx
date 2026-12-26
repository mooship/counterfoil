import { useQueryClient, useSuspenseQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Detail, Row, Rows } from '../../components/rows.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { formatDateTime, formatDay, formatWhen } from '../../i18n/locale.ts';
import { readHeld, useIsKept, useQueue } from '../../offline/queue.ts';
import { unsentWords } from '../../offline/unsent.ts';
import { m } from '../../paraglide/messages.js';
import { passkeysQuery, sessionsQuery } from '../../server/settings.ts';
import { endSession, removePasskey } from '../../sign-in/owner-requests.ts';
import { recoveryGuide } from '../../sign-in/recovery-guide.ts';
import { signOut } from '../../sign-in/requests.ts';
import { StaleNotice } from '../../states/states.tsx';
import { ActionLabel } from './action-label.tsx';
import { AddPasskey } from './add-passkey.tsx';
import { ConfirmSheet } from './confirm-sheet.tsx';
import { quoted } from './describe-write.ts';
import { leaveHere } from './leave.ts';
import * as styles from './settings.css.ts';

type Passkey = Awaited<ReturnType<NonNullable<typeof passkeysQuery.queryFn>>>[number];
type Session = Awaited<ReturnType<NonNullable<typeof sessionsQuery.queryFn>>>[number];

export function PasskeysScreen() {
  const client = useQueryClient();
  const [passkeys, sessions] = useSuspenseQueries({ queries: [passkeysQuery, sessionsQuery] });
  const [news, setNews] = useState('');
  const here = sessions.data.find(({ isCurrent }) => isCurrent);
  const hereFirst = sessions.data.toSorted((a, b) => Number(b.isCurrent) - Number(a.isCurrent));

  function refresh() {
    client.invalidateQueries({ queryKey: passkeysQuery.queryKey });
    client.invalidateQueries({ queryKey: sessionsQuery.queryKey });
  }

  async function remove({ id, name }: Passkey) {
    // Its sessions go with it.
    if (id === here?.passkeyId) return leaveHere(client, () => removePasskey(id));
    await removePasskey(id);
    setNews(m.passkey_is_removed({ passkey: quoted(name) }));
    refresh();
  }

  async function end({ id, isCurrent }: Session) {
    // The same as ending it by its ID, and the cookie goes too.
    if (isCurrent) return leaveHere(client, signOut);
    await endSession(id);
    setNews(m.session_is_ended());
    refresh();
  }

  return (
    <div className={styles.screen}>
      <StaleNotice isStale={passkeys.isRefetchError || sessions.isRefetchError} onRetry={refresh} />
      <p role="status" className={styles.news}>
        {news}
      </p>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.passkeys_heading()}</h2>
        <Rows>
          {passkeys.data.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              isLast={passkeys.data.length === 1}
              isHere={passkey.id === here?.passkeyId}
              onRemove={() => remove(passkey)}
            />
          ))}
        </Rows>
        <AddPasskey
          onAdded={(name) => {
            setNews(m.passkey_is_added({ passkey: quoted(name) }));
            refresh();
          }}
        />
      </section>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.sessions_heading()}</h2>
        <Rows>
          {hereFirst.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              passkey={passkeys.data.find(({ id }) => id === session.passkeyId)?.name ?? ''}
              onEnd={() => end(session)}
            />
          ))}
        </Rows>
      </section>
    </div>
  );
}

function PasskeyRow({
  passkey,
  isLast,
  isHere,
  onRemove,
}: {
  passkey: Passkey;
  isLast: boolean;
  isHere: boolean;
  onRemove: () => Promise<void>;
}) {
  const { id, createdAt, lastUsedAt } = passkey;
  const sheetName = `remove ${id}`;
  const sheet = useSheet(sheetName);
  const name = quoted(passkey.name);

  return (
    <Row
      name={passkey.name}
      headingLevel={3}
      action={
        <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
          <ActionLabel
            short={m.passkey_remove()}
            full={m.passkey_remove_label({ passkey: name })}
          />
        </Button>
      }
    >
      <Detail>
        {lastUsedAt === null
          ? m.passkey_dates_unused({ added: formatDay(createdAt) })
          : m.passkey_dates({ added: formatDay(createdAt), used: formatWhen(lastUsedAt) })}
      </Detail>
      {isHere && <Detail>{m.passkey_here()}</Detail>}
      {isLast ? (
        <Sheet {...sheet} title={m.passkey_last_title()} closeLabel={m.close()}>
          <div className={styles.words}>
            <p>{m.passkey_last()}</p>
            <p>{m.passkey_last_lost()}</p>
            <a className={styles.standingLink} href={recoveryGuide}>
              {m.setup_recover()}
            </a>
          </div>
        </Sheet>
      ) : (
        <ConfirmSheet
          name={sheetName}
          title={m.passkey_remove_title({ passkey: name })}
          action={m.passkey_remove_confirm()}
          pending={m.device_prompt()}
          onConfirm={onRemove}
        >
          <p>{m.passkey_remove_what()}</p>
          <p>{m.passkey_remove_offline()}</p>
          {isHere && (
            <p>
              <strong>{m.passkey_remove_here()}</strong>
            </p>
          )}
          {isHere && <Unsent />}
        </ConfirmSheet>
      )}
    </Row>
  );
}

function SessionRow({
  session,
  passkey,
  onEnd,
}: {
  session: Session;
  passkey: string;
  onEnd: () => Promise<void>;
}) {
  const { id, createdAt, lastUsedAt, isCurrent } = session;
  const sheetName = `end ${id}`;
  const sheet = useSheet(sheetName);

  return (
    <Row
      name={isCurrent ? m.session_here() : m.session_elsewhere()}
      headingLevel={3}
      action={
        <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
          <ActionLabel
            short={m.session_end()}
            full={
              isCurrent
                ? m.session_end_here_label()
                : m.session_end_label({
                    passkey: quoted(passkey),
                    when: formatDateTime(new Date(createdAt)),
                  })
            }
          />
        </Button>
      }
    >
      {/* The last use to the day only, as a session is noted once a day. */}
      <Detail>
        {m.session_dates({
          passkey: quoted(passkey),
          when: formatDay(createdAt),
          used: formatDay(lastUsedAt),
        })}
      </Detail>
      <ConfirmSheet
        name={sheetName}
        title={isCurrent ? m.session_end_here_title() : m.session_end_title()}
        action={m.session_end()}
        pending={m.signing_out()}
        onConfirm={onEnd}
      >
        <p>{m.session_end_what()}</p>
        {isCurrent ? <Unsent /> : <p>{m.session_end_offline()}</p>}
      </ConfirmSheet>
    </Row>
  );
}

/** What signing out here would lose. */
function Unsent() {
  const words = unsentWords(useQueue().length, useIsKept());
  // The device is looked at again, as what waits there may not have been read.
  useEffect(() => void readHeld(), []);
  return (
    words && (
      <p>
        <strong>{words}</strong>
      </p>
    )
  );
}
