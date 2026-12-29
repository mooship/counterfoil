import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '../../components/button.tsx';
import { m } from '../../paraglide/messages.js';
import { askToInstall, onInstallOffer, readInstallOffer } from '../../pwa/install-prompt.ts';
import { installPath } from './install-path.ts';
import { useKeptFocus } from './kept-focus.ts';
import * as styles from './settings.css.ts';

/** Whether this is the installed app. Safari on an iPhone says so in a way of its own. */
const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

const lines = {
  ios: m.install_ios,
  'mac-safari': m.install_mac_safari,
  'firefox-windows': m.install_firefox_windows,
  'firefox-android': m.install_firefox_android,
  'firefox-without': m.install_firefox_without,
  other: m.install_other,
};

/**
 * A button where the browser has offered to install, and otherwise how this browser does it. Once
 * accepted, it says for the rest of the visit what the browser is doing.
 */
export function InstallApp() {
  const offer = useSyncExternalStore(onInstallOffer, readInstallOffer);
  const heading = useRef<HTMLHeadingElement>(null);
  const kept = useKeptFocus(heading, undefined, heading);
  // How things stood as this visit began. A tab that is kept alive is hidden as it is left, which
  // ends the visit.
  const [before, setBefore] = useState(readInstallOffer);
  useEffect(() => () => setBefore(readInstallOffer()), []);

  const isDone = offer === 'accepted' || offer === 'installed';
  // Heard of during this visit, so there is something to say even in the window of the app.
  const isNews = isDone && offer !== before;
  if (!isNews && (offer === 'installed' || isInstalled())) return null;
  const isOffered = offer === 'offered' || offer === 'asking';
  const path = installPath(navigator);

  return (
    <section className={styles.section}>
      <h2 className={styles.heading} ref={heading} tabIndex={-1}>
        {m.install_heading()}
      </h2>
      {isOffered && (
        <div className={styles.actions} {...kept}>
          <Button pending={offer === 'asking'} onClick={() => void askToInstall()}>
            {m.install_action()}
          </Button>
        </div>
      )}
      {!isOffered && !isNews && (
        <>
          <p>{lines[path]()}</p>
          {path === 'ios' && <p className={styles.quiet}>{m.install_after()}</p>}
        </>
      )}
      <p role="status" className={styles.status}>
        {isNews && (offer === 'installed' ? m.install_installed() : m.install_installing())}
      </p>
    </section>
  );
}
