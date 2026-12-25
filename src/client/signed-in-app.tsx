/*
 * The app, apart from the consent page, in one import: what it is made of is then sent as one
 * file, and the consent page has none of it.
 */
import { App } from './app.tsx';
import { createAppRouter } from './frame/routes.tsx';
import { createQueryClient } from './server/queries.ts';

export const signedInApp = () => (
  <App router={createAppRouter()} queryClient={createQueryClient()} />
);
