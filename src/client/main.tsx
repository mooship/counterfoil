import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Here and not in global.css.ts, as the build drops a plain style sheet that such a file imports.
import './design/fonts/archivo.css';
import './design/global.css.ts';
import { readConsent } from './connect/consent.ts';
import { reloadPage } from './frame/reload.ts';
import { languageTag } from './i18n/locale.ts';
import { m } from './paraglide/messages.js';
import { watchForInstallPrompt } from './pwa/install-prompt.ts';
import { UnreachablePage } from './sign-in/unreachable-page.tsx';

// Before anything is drawn or fetched, as the browser says it only once.
watchForInstallPrompt();

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');
const root = createRoot(container);
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);
document.documentElement.lang = languageTag();

// Said by what is already here, as a file that could not be fetched may not be there to fetch.
// Loading the page again also gets what a newer build has put in its place.
const showUnfetched = () =>
  show(
    <UnreachablePage
      title={m.problem_title()}
      message={m.unreachable()}
      action={m.reload()}
      onRetry={reloadPage}
    />,
  );

// Nothing here is awaited at the top. A file fetched from one that is still waiting for it cannot
// import from it, so all that they share would be sent as dozens of small files, which together
// are some 10 kB more.
if (import.meta.env.DEV && location.pathname === '/design') {
  import('./design/gallery.tsx').then(({ Gallery }) => show(<Gallery />));
} else {
  const query = location.search.slice(1);
  const consent = readConsent(document, query);
  if (consent) {
    import('./connect/consent-page.tsx').then(({ ConsentPage }) => {
      // Going back can bring this page as it was left, waiting for the browser to leave.
      addEventListener('pageshow', (event) => event.persisted && location.reload());
      show(<ConsentPage consent={consent} query={query} reload={reloadPage} />);
    }, showUnfetched);
  } else {
    import('./signed-in-app.tsx')
      .then(({ signedInApp }) => signedInApp())
      .then(show, showUnfetched);
  }
}
