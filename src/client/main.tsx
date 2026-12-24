import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/global.css.ts';
import { App } from './app.tsx';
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
  root.render(
    <StrictMode>
      <App path={location.pathname} wasSignedIn={isSignedIn()} />
    </StrictMode>,
  );
}
