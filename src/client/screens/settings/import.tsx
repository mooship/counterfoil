import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ImportSummary } from '#api/client-type.ts';
import { exportLists } from '#domain/export-file.ts';
import { Breakable } from '../../components/breakable.tsx';
import { Button } from '../../components/button.tsx';
import { pageHeading } from '../../frame/focus-heading.ts';
import { formatDateTime, formatNumber, languageTag } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { noteWrite, refreshLibrary } from '../../server/after-write.ts';
import { importStateQuery } from '../../server/settings.ts';
import { mustBeOnline, RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { StaleNotice } from '../../states/states.tsx';
import { FailureNotice } from './failure-notice.tsx';
import {
  type CheckedFile,
  cancelUnclear,
  checkFile,
  finishImport,
  forgetImport,
  ImportUnclear,
  type Progress,
} from './import-file.ts';
import { useKeptFocus } from './kept-focus.ts';
import * as styles from './settings.css.ts';
import { spoken } from './time-zones.ts';

export function ImportScreen() {
  const [news, setNews] = useState<string>();
  return (
    <div className={styles.screen}>
      <p role="status" className={styles.news}>
        {news}
      </p>
      {news ? (
        <p>
          <Link to="/" className={styles.standingLink}>
            {m.import_see()}
          </Link>
        </p>
      ) : (
        <Import onDone={setNews} />
      )}
    </div>
  );
}

/** With these the file is of no more use, and has to be chosen again if at all. */
const final = new Set(['import_gone', 'library_not_empty']);

function Import({ onDone }: { onDone: (news: string) => void }) {
  const client = useQueryClient();
  const { data: now, isRefetchError, refetch } = useSuspenseQuery(importStateQuery);
  const [progress, setProgress] = useState<Progress>();
  const [checked, setChecked] = useState<CheckedFile>();
  /** What is said beside the buttons while an import is under way. */
  const [step, setStep] = useState<string>();
  const [isCancelled, setIsCancelled] = useState(false);
  /** Whether the file was imported after all is not known, so nothing here may deny it. */
  const [isUnclear, setIsUnclear] = useState(false);
  const checking = useAttempt();
  const importing = useAttempt();
  const leaving = useRef<AbortController>(null);
  /** What the server keeps for this page, and has to be told to forget. */
  const kept = useRef<string>(null);
  const isGone = useRef(false);
  const failure = checking.failure ?? importing.failure;
  const importNews = importing.isPending ? step : undefined;
  const retryNews = checking.isPending && progress?.isRetrying ? m.export_retrying() : undefined;
  const choice = useRef<HTMLDivElement>(null);
  const focusKeeper = useKeptFocus(choice, failure?.message ?? importNews ?? retryNews);

  /** If this fails, the server forgets the file by itself in a day. */
  async function forget() {
    const id = kept.current;
    kept.current = null;
    // It is not one that was left behind, which the page would offer to delete.
    client.setQueryData(importStateQuery.queryKey, (known) => known && { ...known, waiting: null });
    if (id) await forgetImport(id).catch(() => {});
    if (!isGone.current) await refetch();
  }

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      leaving.current?.abort();
      // The page may be hidden and not gone, while nobody is signed in.
      setChecked(undefined);
      const id = kept.current;
      // While parts are on their way, `check` sees to it once the last has arrived.
      if (!id || leaving.current) return;
      kept.current = null;
      forgetImport(id).catch(() => {});
    };
  }, []);

  function check(file: File) {
    const controller = new AbortController();
    leaving.current = controller;
    setChecked(undefined);
    setProgress(undefined);
    setIsCancelled(false);
    setIsUnclear(false);
    importing.clear();
    checking.attempt(async () => {
      const { signal } = controller;
      const onKept = (id: string) => {
        kept.current = id;
      };
      // Said at once, and before a part is retried for a connection that is not there.
      await mustBeOnline();
      try {
        setChecked(await checkFile(file, { onProgress: setProgress, onKept, signal }));
        leaving.current = null;
      } catch (error) {
        leaving.current = null;
        // Only now, when nothing is on its way that could come after it.
        await forget();
        if (!signal.aborted) throw error;
      }
    });
  }

  function arrive(news: string, note?: string) {
    onDone(news);
    // The buttons are gone, and the page begins with the news.
    if (!isGone.current) pageHeading()?.focus();
    refreshLibrary(client, undefined, note);
  }

  function finish(id: string) {
    setStep(isUnclear ? m.import_asking() : m.device_prompt());
    importing.attempt(async () => {
      // Leaving the page now must not take the file away from under the server.
      kept.current = null;
      let outcome: 'imported' | 'unknown';
      let note: string | undefined;
      try {
        const onAsked = () => setStep(m.device_prompt());
        const onProved = async () => {
          setStep(m.import_importing());
          note = await noteWrite(client);
        };
        outcome = await finishImport(id, { isUnclear, onAsked, onProved });
      } catch (error) {
        const isLost = error instanceof ImportUnclear;
        kept.current = id;
        const isFinal = error instanceof RequestFailed && final.has(error.failure.code ?? '');
        // Whatever stops a later try, the server may still be at work on the first.
        setIsUnclear((wasUnclear) => !isFinal && (isLost || wasUnclear));
        if (isFinal) setChecked(undefined);
        if (isFinal || (isGone.current && !isLost)) await forget();
        throw error;
      }
      arrive(outcome === 'imported' ? m.import_done() : m.import_unknown(), note);
    });
  }

  /** After an unclear end. The buttons stay until the server has said what became of the file. */
  function giveUp(
    id: string,
    news: { imported: string; unknown: string },
    onForgotten: () => void,
  ) {
    setStep(m.import_asking());
    importing.attempt(async () => {
      await mustBeOnline();
      const outcome = await cancelUnclear(id);
      kept.current = null;
      if (outcome !== 'not imported') {
        arrive(news[outcome]);
        return;
      }
      setIsUnclear(false);
      setChecked(undefined);
      if (!isGone.current) onForgotten();
    });
  }

  function choose(file: File) {
    if (isUnclear && checked) {
      const news = {
        imported: m.import_done_before_other(),
        unknown: m.import_unknown_before_other(),
      };
      giveUp(checked.id, news, () => check(file));
    } else {
      check(file);
    }
  }

  function cancel() {
    if (isUnclear && checked) {
      const news = { imported: m.import_done_before_cancel(), unknown: m.import_unknown() };
      giveUp(checked.id, news, () => {
        setIsCancelled(true);
        forget();
      });
      return;
    }
    leaving.current?.abort();
    setChecked(undefined);
    setIsCancelled(true);
    importing.clear();
    // While parts are on their way, `check` sees to it once the last has arrived.
    if (!leaving.current) forget();
  }

  const isBusy = checking.isPending || importing.isPending;
  const isIdle = !(isBusy || checked);
  // One of the two says it.
  const isRefusedAsFull = failure?.code === 'library_not_empty';

  return (
    <div className={styles.screen} {...focusKeeper}>
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      {isIdle && !now.isLibraryEmpty ? (
        !isRefusedAsFull && <p>{m.import_not_empty()}</p>
      ) : (
        <div className={styles.section}>
          {!checked && <p>{m.import_intro()}</p>}
          {!checked && <p>{m.import_empty_means()}</p>}
          <p>{m.import_own_file()}</p>
        </div>
      )}
      {isIdle && now.waiting && <Unfinished id={now.waiting} onForgotten={refetch} />}
      <section className={styles.section}>
        {(now.isLibraryEmpty || !isIdle) && (
          <div ref={choice} className={styles.actions}>
            <ChooseFile isOther={checked !== undefined} pending={isBusy} onChoose={choose} />
          </div>
        )}
        <p role="status" className={styles.status}>
          {isCancelled
            ? m.import_cancelled()
            : checking.isPending
              ? m.import_checking()
              : checked && !isUnclear && m.import_checked()}
        </p>
        {/* On its own, as what is above would be read out again with it. */}
        <p role="status" className={styles.news}>
          {retryNews}
        </p>
        {/* In no live region, or it would be read out at each part. */}
        {checking.isPending && progress && (
          <p className={styles.quiet}>{m.import_so_far({ share: percent(progress.share) })}</p>
        )}
        {checked && <FileSummary {...checked} />}
        {/* By the buttons, as what is in the file can fill a small screen. */}
        <p role="status" className={styles.news}>
          {importNews}
        </p>
        <FailureNotice>{failure?.message}</FailureNotice>
        {!isIdle && !isCancelled && (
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
    </div>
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
    <>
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
    </>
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
  const heading = useRef<HTMLHeadingElement>(null);
  // Before the button that imports it, which could otherwise be met without what is said here.
  useEffect(() => {
    const { current: arrival } = heading;
    const from = document.activeElement;
    // Whoever has gone on elsewhere is left there.
    if (from !== document.body && !arrival?.parentElement?.contains(from)) return;
    arrival?.focus({ preventScroll: true });
    arrival?.scrollIntoView({ block: 'start' });
  }, []);
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={styles.arrival}>
        {m.import_summary_heading()}
      </h2>
      <p className={styles.current}>
        <Breakable>{name}</Breakable>
      </p>
      <p>{m.import_exported_at({ time: formatDateTime(new Date(exportedAt)) })}</p>
      <dl className={styles.counts}>
        {exportLists.map((list) => (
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
        <>
          <p>
            <strong>{m.import_over_daily()}</strong>
          </p>
          <p>{m.import_over_daily_try()}</p>
          <p>{m.import_over_daily_refused()}</p>
        </>
      )}
    </>
  );
}

function Unfinished({ id, onForgotten }: { id: string; onForgotten: () => void }) {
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
              await forgetImport(id);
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
