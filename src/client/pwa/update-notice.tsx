import { Button } from '../components/button.tsx';
import { Sheet } from '../components/sheet.tsx';
import { useSheet } from '../frame/use-sheet.ts';
import { m } from '../paraglide/messages.js';
import * as styles from './update-notice.css.ts';

/** `onAccept` loads the new version, which is only ever done when the owner asks. */
export function UpdateNotice({
  hasUnsavedWords,
  onAccept,
}: {
  hasUnsavedWords: () => boolean;
  onAccept: () => void;
}) {
  const sheet = useSheet('update');

  return (
    <div className={styles.notice}>
      <p>{m.update_ready()}</p>
      <Button
        kind="quiet"
        onClick={() => (hasUnsavedWords() ? sheet.onOpenChange(true) : onAccept())}
      >
        {m.update_action()}
      </Button>
      <Sheet {...sheet} title={m.update_unsaved_title()} closeLabel={m.update_keep()}>
        <div className={styles.warning}>
          <p>{m.update_unsaved_what()}</p>
          <Button kind="danger" onClick={onAccept}>
            {m.update_anyway()}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
