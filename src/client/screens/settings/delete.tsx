import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { deleteEverything } from '../../sign-in/owner-requests.ts';
import { keepParting, type Parting } from '../../sign-in/parting.ts';
import { explain, RequestFailed } from '../../sign-in/requests.ts';
import { ConfirmSheet } from './confirm-sheet.tsx';
import { leaveHere, markLeaving } from './leave.ts';
import * as styles from './settings.css.ts';

const SHEET = 'delete everything';
/** Typed as any address, as the routes are made from a list that the types cannot read. */
const exportPage: string = '/settings/export';

export function DeleteScreen() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const sheet = useSheet(SHEET);
  const [step, setStep] = useState(m.device_prompt);
  /** Whether the answer to a deletion that was sent was lost, so that nothing here may deny it. */
  const isUnclear = useRef(false);
  /** Takes back the mark that this sheet set, and no other: a sign-out may have left one. */
  const unmark = useRef<() => void>(null);
  /** Gives up the try that is under way, as far as that can still be done. */
  const underWay = useRef<AbortController>(null);

  // Closing the sheet, or leaving the screen, is taking back the yes.
  useEffect(() => {
    if (sheet.open) return () => underWay.current?.abort();
  }, [sheet.open]);

  async function leave(parting: Parting) {
    keepParting(parting);
    leaveHere(client);
    // In place of the entry of the sheet, which would otherwise be open again after signing in.
    await navigate({ to: '/', replace: true });
  }

  async function remove(sent: () => void) {
    let isSent = false;
    setStep(m.device_prompt());
    const stop = new AbortController();
    underWay.current = stop;
    try {
      await deleteEverything(stop.signal, () => {
        isSent = true;
        // So that the next start clears the device if the page dies before this one can.
        if (!unmark.current) unmark.current = markLeaving();
        sent();
        setStep(m.delete_pending());
      });
    } catch (error) {
      const refused = error instanceof RequestFailed ? error.failure.code : undefined;
      // Signed out since an answer was lost: by the deletion, as likely as not.
      if (isUnclear.current && refused === 'not_signed_in') return leave('maybe_deleted');
      // Given up before it was sent. Nothing is said, as the sheet is gone.
      if (!isSent && stop.signal.aborted) throw error;
      // What a passkey's refusal carries. The device was asked, so the session was still open.
      const code = (error as { code?: unknown }).code;
      if (typeof code === 'string' && code.startsWith('ERROR_')) {
        isUnclear.current = false;
        throw new RequestFailed({ message: m.delete_cancelled() });
      }
      const isLost = error instanceof RequestFailed && (error.mayPass || !refused);
      if (isSent && isLost) isUnclear.current = true;
      // An earlier try stays unclear where this one was not sent.
      else if (isSent && refused !== 'offline') isUnclear.current = false;
      if (isUnclear.current) throw new RequestFailed({ message: m.delete_unclear() });
      unmark.current?.();
      unmark.current = null;
      // The sign-in page takes over, and says that the session has ended.
      if (refused === 'not_signed_in') throw error;
      throw new RequestFailed({ message: m.delete_nothing({ reason: explain(error).message }) });
    }
    await leave('deleted');
  }

  return (
    <div className={styles.screen}>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.delete_goes_heading()}</h2>
        <p>{m.delete_goes_library()}</p>
        <p>{m.delete_goes_rest()}</p>
      </section>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.delete_stays_heading()}</h2>
        <p>{m.delete_stays()}</p>
      </section>
      <section className={styles.section}>
        <h2 className={styles.heading}>{m.delete_copies_heading()}</h2>
        <p>{m.delete_copies()}</p>
        <p>{m.delete_recovery()}</p>
        <p>{m.delete_outside()}</p>
      </section>
      <section className={styles.section}>
        <p>
          <strong>{m.delete_final()}</strong>
        </p>
        <p>{m.delete_over_daily()}</p>
        <p>{m.delete_export_first()}</p>
        <Link to={exportPage} className={styles.standingLink}>
          {m.delete_export_link()}
        </Link>
        <div className={styles.actions}>
          <Button kind="danger" onClick={() => sheet.onOpenChange(true)}>
            {m.delete_action()}
          </Button>
        </div>
      </section>
      <ConfirmSheet
        name={SHEET}
        title={m.delete_confirm_title()}
        action={m.delete_confirm()}
        pending={step}
        onConfirm={remove}
      >
        <p>{m.delete_confirm_what()}</p>
      </ConfirmSheet>
    </div>
  );
}
