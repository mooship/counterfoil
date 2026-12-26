import { useEffect, useRef, useState } from 'react';
import type { ExportKind } from '#domain/library-export.ts';
import { Button } from '../../components/button.tsx';
import { languageTag } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { fetchExport, type Progress, saveFile } from './export-file.ts';
import * as styles from './settings.css.ts';

export function ExportScreen() {
  return (
    <div className={styles.screen}>
      <p>{m.export_intro()}</p>
      <ExportSection
        kind="library"
        heading={m.export_library_heading()}
        description={m.export_library_description()}
        action={m.export_library()}
        saveAction={m.export_library_save()}
      />
      <ExportSection
        kind="viewings"
        heading={m.export_viewings_heading()}
        description={m.export_viewings_description()}
        action={m.export_viewings()}
        saveAction={m.export_viewings_save()}
      />
    </div>
  );
}

const notices = { retrying: m.export_retrying, restarted: m.export_restarted };

function sizeOf(size: number): string {
  const isSmall = size < 1_000_000;
  return new Intl.NumberFormat(languageTag(), {
    style: 'unit',
    unit: isSmall ? 'kilobyte' : 'megabyte',
    maximumFractionDigits: isSmall ? 0 : 1,
  }).format(isSmall ? Math.ceil(size / 1_000) : size / 1_000_000);
}

/**
 * Two presses: one for the passkey and the file, and one to save it, as an iPhone opens the
 * share sheet only in answer to a press. The file is kept no longer than this page.
 */
function ExportSection({
  kind,
  heading,
  description,
  action,
  saveAction,
}: {
  kind: ExportKind;
  heading: string;
  description: string;
  action: string;
  saveAction: string;
}) {
  // None until the passkey check has passed.
  const [progress, setProgress] = useState<Progress>();
  const [file, setFile] = useState<File>();
  const making = useAttempt();
  const saving = useAttempt();
  const leaving = useRef<AbortController>(null);
  useEffect(() => () => leaving.current?.abort(), []);

  function make() {
    const controller = new AbortController();
    leaving.current = controller;
    setProgress(undefined);
    saving.clear();
    making.attempt(async () => {
      const onProgress = (made: Progress) => {
        setProgress(made);
        setFile(undefined);
      };
      setFile(await fetchExport(kind, onProgress, controller.signal));
    });
  }

  const failure =
    making.failure?.message ?? (saving.failure && m.export_save_failed({ button: saveAction }));
  const alert = useRef<HTMLParagraphElement>(null);
  // Large text can put it under the bar of tabs. Whoever has gone on elsewhere is left there.
  useEffect(() => {
    const words = alert.current;
    if (failure && words?.parentElement?.contains(document.activeElement)) {
      words.scrollIntoView({ block: 'nearest' });
    }
  }, [failure]);

  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{heading}</h2>
      <p>{description}</p>
      <div className={styles.actions}>
        <Button kind="quiet" pending={making.isPending} onClick={make}>
          {action}
        </Button>
      </div>
      <p role="status" className={styles.status}>
        {making.isPending
          ? progress
            ? m.export_pending()
            : m.device_prompt()
          : file && m.export_ready({ file: file.name, size: sizeOf(file.size) })}
      </p>
      {/* On its own, as what is above would be read out again with it. */}
      <p role="status" className={styles.news}>
        {making.isPending && progress?.notice && notices[progress.notice]()}
      </p>
      {/* In no live region, or it would be read out at each part. */}
      {making.isPending && progress && progress.bytes > 0 && (
        <p className={styles.quiet}>{m.export_so_far({ size: sizeOf(progress.bytes) })}</p>
      )}
      <p ref={alert} role="alert" className={styles.failure}>
        {failure}
      </p>
      {file && (
        <div className={styles.actions}>
          <Button pending={saving.isPending} onClick={() => saving.attempt(() => saveFile(file))}>
            {saveAction}
          </Button>
        </div>
      )}
    </section>
  );
}
