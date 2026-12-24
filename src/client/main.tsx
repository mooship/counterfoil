import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/global.css.ts';
import { App } from './app.tsx';
import { readConsent } from './connect/consent.ts';
import { isSignedIn } from './sign-in/requests.ts';

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');
const root = createRoot(container);

if (import.meta.env.DEV && location.pathname === '/design') {
  const { Gallery } = await import('./design/gallery.tsx');
  root.render(
    <StrictMode>
      <Gallery />
    </StrictMode>,
  );
} else {
  const query = location.search.slice(1);
  const consent = readConsent(document, query);
  // Going back can bring this page as it was left, waiting for the browser to leave.
  if (consent) addEventListener('pageshow', (event) => event.persisted && location.reload());
  root.render(
    <StrictMode>
      <App
        path={location.pathname}
        wasSignedIn={consent ? Promise.resolve(false) : isSignedIn()}
        consentPage={
          consent && {
            consent,
            query,
            reload: () => location.reload(),
          }
        }
      />
    </StrictMode>,
  );
}
