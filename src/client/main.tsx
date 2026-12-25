import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/global.css.ts';
// For the page at /privacy, which the Worker writes and which has no script of its own.
import './privacy/privacy.css.ts';
import { readConsent } from './connect/consent.ts';
import { languageTag } from './i18n/locale.ts';

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');
const root = createRoot(container);
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);
document.documentElement.lang = languageTag();

if (import.meta.env.DEV && location.pathname === '/design') {
  const { Gallery } = await import('./design/gallery.tsx');
  show(<Gallery />);
} else {
  const query = location.search.slice(1);
  const consent = readConsent(document, query);
  if (consent) {
    const { ConsentPage } = await import('./connect/consent-page.tsx');
    // Going back can bring this page as it was left, waiting for the browser to leave.
    addEventListener('pageshow', (event) => event.persisted && location.reload());
    show(<ConsentPage consent={consent} query={query} reload={() => location.reload()} />);
  } else {
    const [{ App }, { createAppRouter }, { createQueryClient }] = await Promise.all([
      import('./app.tsx'),
      import('./frame/routes.tsx'),
      import('./server/queries.ts'),
    ]);
    show(<App router={createAppRouter()} queryClient={createQueryClient()} />);
  }
}
