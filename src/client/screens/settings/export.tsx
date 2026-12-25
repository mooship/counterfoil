import { useEffect, useRef, useState } from 'react';
import type { ExportKind } from '#domain/library-export.ts';
import { Button } from '../../components/button.tsx';
import { languageTag } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { fetchExport, saveFile } from './export-file.ts';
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
      />
      <ExportSection
        kind="viewings"
        heading={m.export_viewings_heading()}
        description={m.export_viewings_description()}
        action={m.export_viewings()}
      />
    </div>
  );
}

function sizeOf({ size }: File): string {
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
}: {
  kind: ExportKind;
  heading: string;
  description: string;
  action: string;
}) {
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [file, setFile] = useState<File>();
  const making = useAttempt();
  const saving = useAttempt();
  const leaving = useRef<AbortController>(null);
  useEffect(() => () => leaving.current?.abort(), []);

  function make() {
    const controller = new AbortController();
    leaving.current = controller;
    setIsConfirmed(false);
    setFile(undefined);
    saving.clear();
    making.attempt(async () => {
      setFile(await fetchExport(kind, () => setIsConfirmed(true), controller.signal));
    });
  }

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
        {making.isPending && (isConfirmed ? m.export_pending() : m.device_prompt())}
        {file && m.export_ready({ file: file.name, size: sizeOf(file) })}
      </p>
      <p role="alert" className={styles.failure}>
        {(making.failure ?? saving.failure)?.message}
      </p>
      {file && (
        <div className={styles.actions}>
          <Button pending={saving.isPending} onClick={() => saving.attempt(() => saveFile(file))}>
            {m.export_save()}
          </Button>
        </div>
      )}
    </section>
  );
}
