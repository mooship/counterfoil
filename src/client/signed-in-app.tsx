/*
 * The app, apart from the consent page, in one import: what it is made of is then sent as one
 * file, and the consent page has none of it.
 */
import { App } from './app.tsx';
import { createAppRouter } from './frame/routes.tsx';
import { openLibrary } from './screens/open-library.ts';
import { createQueryClient } from './server/queries.ts';

export async function signedInApp() {
  const queryClient = createQueryClient();
  await openLibrary(queryClient);
  return <App router={createAppRouter()} queryClient={queryClient} />;
}
