import { useRef, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { useFetched } from '../../frame/use-fetched.ts';
import { useSheet } from '../../frame/use-sheet.ts';
import { m } from '../../paraglide/messages.js';
import { Waiting } from '../../states/states.tsx';
import * as styles from './load-log-sheet.css.ts';
import { loadLogSheet } from './load-log-sheet.ts';
import type { LogRequest } from './log-sheet.tsx';

type Asked<Request = LogRequest> = Request extends unknown ? Omit<Request, 'number'> : never;

/**
 * The form for a screen that opens it. It is a sheet in the history under `name`, and its
 * code is fetched when it is about to be used.
 */
export function useLogForm(name: string) {
  const sheet = useSheet(name);
  const [request, setRequest] = useState<LogRequest>();
  const [isGone, setGone] = useState(false);
  const opener = useRef<HTMLElement>(null);
  const { value, prepare, retry, retryLabel, isSlow, hasFailed } = useFetched(
    sheet.open,
    loadLogSheet,
  );

  function open(asked: Asked) {
    prepare();
    setGone(false);
    opener.current = document.activeElement as HTMLElement | null;
    setRequest((last) => ({ ...asked, number: (last?.number ?? 0) + 1 }) as LogRequest);
    sheet.onOpenChange(true);
  }

  return {
    isOpen: sheet.open,
    open,
    prepare,
    /** Whether what the form was opened from has since been deleted. */
    isGone,
    setGone,
    /** What had the focus as it was last opened. */
    opener: () => opener.current,
    /** Said where the screen has it, while there is no form to say it in. */
    failure: (isSlow || hasFailed) && (
      <div className={styles.notice}>
        {isSlow && <Waiting />}
        {hasFailed && (
          <>
            <p role="status">{m.form_failed()}</p>
            <Button kind="quiet" onClick={retry}>
              {retryLabel}
            </Button>
          </>
        )}
      </div>
    ),
    /** The form, once its code has arrived, and what it is to be given. */
    Form: value?.LogSheet,
    props: { sheet, request },
  };
}
