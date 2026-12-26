import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ImportSummary } from '#api/client-type.ts';
import { Breakable } from '../../components/breakable.tsx';
import { Button } from '../../components/button.tsx';
import { formatDateTime, formatNumber, languageTag } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { importStateQuery, refreshLibrary } from '../../server/settings.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { StaleNotice } from '../../states/states.tsx';
import { pageHeading } from './confirm-sheet.tsx';
import { FailureNotice } from './failure-notice.tsx';
import {
  type CheckedFile,
  checkFile,
  finishImport,
  forgetImport,
  type Progress,
} from './import-file.ts';
import * as styles from './settings.css.ts';
import { spoken } from './time-zones.ts';

export function ImportScreen() {
  const [isDone, setIsDone] = useState(false);
  return (
    <div className={styles.screen}>
      <p role="status" className={styles.news}>
        {isDone && m.import_done()}
      </p>
      {isDone ? (
        <p>
          <Link to="/" className={styles.standingLink}>
            {m.import_see()}
          </Link>
        </p>
      ) : (
        <Import onDone={() => setIsDone(true)} />
      )}
    </div>
  );
}

/** With these the file is of no more use, and has to be chosen again if at all. */
const final = new Set(['import_gone', 'library_not_empty']);

function Import({ onDone }: { onDone: () => void }) {
  const client = useQueryClient();
  const { data: now, isRefetchError, refetch } = useSuspenseQuery(importStateQuery);
  const [progress, setProgress] = useState<Progress>();
  const [checked, setChecked] = useState<CheckedFile>();
  const [isProved, setIsProved] = useState(false);
  const checking = useAttempt();
  const importing = useAttempt();
  const leaving = useRef<AbortController>(null);
  const isKept = useRef(false);

  /** Not waited for, and if it fails the server forgets the file by itself in a day. */
  function forget() {
    isKept.current = false;
    return forgetImport().then(
      () => refetch(),
      () => {},
    );
  }

  useEffect(
    () => () => {
      leaving.current?.abort();
      if (!isKept.current) return;
      forgetImport().catch(() => {});
      // The page may be hidden and not gone, while nobody is signed in.
      isKept.current = false;
      setChecked(undefined);
    },
    [],
  );

  function check(file: File) {
    const controller = new AbortController();
    leaving.current = controller;
    isKept.current = false;
    setChecked(undefined);
    setProgress(undefined);
    importing.clear();
    checking.attempt(async () => {
      try {
        const good = await checkFile(file, setProgress, controller.signal);
        isKept.current = true;
        setChecked(good);
      } catch (error) {
        // Only now, when nothing is on its way that could come after it.
        await forget();
        if (!controller.signal.aborted) throw error;
      }
    });
  }

  function finish(id: string) {
    setIsProved(false);
    importing.attempt(async () => {
      // Leaving the page now must not take the file away from under the server.
      isKept.current = false;
      try {
        await finishImport(id, () => setIsProved(true));
      } catch (error) {
        isKept.current = true;
        if (error instanceof RequestFailed && final.has(error.failure.code ?? '')) {
          setChecked(undefined);
          await forget();
        }
        throw error;
      }
      onDone();
      // The buttons are gone, and the page begins with the news.
      pageHeading()?.focus();
      refreshLibrary(client);
    });
  }

  function cancel() {
    leaving.current?.abort();
    setChecked(undefined);
    importing.clear();
    if (isKept.current) forget();
    pageHeading()?.focus();
  }

  const isBusy = checking.isPending || importing.isPending;
  const isIdle = !(isBusy || checked);

  return (
    <>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      {isIdle && !now.isLibraryEmpty ? (
        <p>{m.import_not_empty()}</p>
      ) : (
        <div className={styles.section}>
          <p>{m.import_intro()}</p>
          <p>{m.import_empty_means()}</p>
          <p>{m.import_own_file()}</p>
        </div>
      )}
      {isIdle && now.isWaiting && <Unfinished onForget={forgetImport} onForgotten={refetch} />}
      <section className={styles.section}>
        {(now.isLibraryEmpty || !isIdle) && (
          <ChooseFile isOther={checked !== undefined} pending={isBusy} onChoose={check} />
        )}
        <p role="status" className={styles.status}>
          {checking.isPending ? m.import_checking() : checked && m.import_checked()}
        </p>
        {/* On its own, as what is above would be read out again with it. */}
        <p role="status" className={styles.news}>
          {checking.isPending && progress?.isRetrying && m.export_retrying()}
        </p>
        {/* In no live region, or it would be read out at each part. */}
        {checking.isPending && progress && (
          <p className={styles.quiet}>{m.import_so_far({ share: percent(progress.share) })}</p>
        )}
        {checked && <FileSummary {...checked} />}
        {/* By the buttons, as what is in the file can fill a small screen. */}
        <p role="status" className={styles.news}>
          {importing.isPending && (isProved ? m.import_importing() : m.device_prompt())}
        </p>
        <FailureNotice>{(checking.failure ?? importing.failure)?.message}</FailureNotice>
        {!isIdle && (
          <div className={styles.actions}>
            {checked && (
              <Button pending={importing.isPending} onClick={() => finish(checked.id)}>
                {m.import_library()}
              </Button>
            )}
            <Button kind="quiet" pending={importing.isPending} onClick={cancel}>
              {m.import_cancel()}
            </Button>
          </div>
        )}
      </section>
    </>
  );
}

const percent = (share: number) =>
  // Down, so that it is all only once it is.
  new Intl.NumberFormat(languageTag(), { style: 'percent' }).format(Math.floor(share * 100) / 100);

/** A button of this app, as the browser's own for a file speaks the browser's language. */
function ChooseFile({
  isOther,
  pending,
  onChoose,
}: {
  isOther: boolean;
  pending: boolean;
  onChoose: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.actions}>
      <Button
        kind={isOther ? 'quiet' : 'primary'}
        pending={pending}
        onClick={() => input.current?.click()}
      >
        {isOther ? m.import_choose_other() : m.import_choose()}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={({ currentTarget }) => {
          const [file] = currentTarget.files ?? [];
          // Or choosing the same one again would be no change.
          currentTarget.value = '';
          if (file) onChoose(file);
        }}
      />
    </div>
  );
}

const names = {
  titles: m.import_titles,
  stubs: m.import_stubs,
  viewings: m.import_viewings,
  suggestions: m.import_suggestions,
  tasteRules: m.import_taste_rules,
  changes: m.import_changes,
} satisfies Record<keyof ImportSummary['counts'], () => string>;

function FileSummary({ name, summary }: CheckedFile) {
  const { counts, exportedAt, timeZone, isOverDailyWrites } = summary;
  const lists = Object.keys(names) as (keyof typeof names)[];
  return (
    <>
      <h2 className={styles.heading}>{m.import_summary_heading()}</h2>
      <p className={styles.current}>
        <Breakable>{name}</Breakable>
      </p>
      <p>{m.import_exported_at({ time: formatDateTime(new Date(exportedAt)) })}</p>
      <dl className={styles.counts}>
        {lists.map((list) => (
          <div key={list} className={styles.count}>
            <dt>{names[list]()}</dt>
            <dd>{formatNumber(counts[list])}</dd>
          </div>
        ))}
      </dl>
      <p>{m.import_what()}</p>
      {timeZone && (
        <p>
          <Breakable>{m.import_time_zone({ zone: spoken(timeZone) })}</Breakable>
        </p>
      )}
      {isOverDailyWrites && (
        <p>
          <strong>{m.import_over_daily()}</strong>
        </p>
      )}
    </>
  );
}

function Unfinished({
  onForget,
  onForgotten,
}: {
  onForget: () => Promise<unknown>;
  onForgotten: () => void;
}) {
  const { failure, isPending, attempt } = useAttempt();
  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{m.import_unfinished_heading()}</h2>
      <p>{m.import_unfinished()}</p>
      <div className={styles.actions}>
        <Button
          kind="quiet"
          pending={isPending}
          onClick={() =>
            attempt(async () => {
              await onForget();
              // This section goes, and its button with it.
              pageHeading()?.focus();
              onForgotten();
            })
          }
        >
          {m.import_unfinished_forget()}
        </Button>
      </div>
      <FailureNotice>{failure?.message}</FailureNotice>
    </section>
  );
}
