import { m } from '../../paraglide/messages.js';
import * as styles from './settings.css.ts';

/** Whether this is the installed app. Safari on an iPhone says so in a way of its own. */
const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

/** An iPhone offers no prompt to install, so this says how. */
export function InstallSteps() {
  if (isInstalled()) return null;

  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{m.install_heading()}</h2>
      <p>{m.install_intro()}</p>
      <ol className={styles.steps}>
        <li>{m.install_step_safari()}</li>
        <li>{m.install_step_share()}</li>
        <li>{m.install_step_choose()}</li>
        <li>{m.install_step_add()}</li>
      </ol>
      <p className={styles.quiet}>{m.install_after()}</p>
    </section>
  );
}
