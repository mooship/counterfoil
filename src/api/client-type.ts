import type { JSONParsed } from 'hono/utils/types';
import type { errorMessages } from '#application/error.ts';
import type { ImportSummary as Summary } from '#application/import/check-import.ts';
import type { ownerRoutes } from './auth/owner-routes.ts';
import type { connectedAppRoutes } from './connect/app-routes.ts';
import type { importRoutes } from './import/routes.ts';
import type { libraryRoutes } from './library/routes.ts';
import type { settingsRoutes } from './settings/routes.ts';

/*
 * All that the client may know of the server: types only, worked out from the routes, so
 * that nothing of the server is ever in what a browser loads.
 */

/** Everything under /api that needs a session. */
export type Api =
  | ReturnType<typeof libraryRoutes>
  | ReturnType<typeof importRoutes>
  | ReturnType<typeof settingsRoutes>
  | ReturnType<typeof ownerRoutes>
  | ReturnType<typeof connectedAppRoutes>;

/** What any request may be refused with, before its route is reached or if the server fails. */
export type ApiError = {
  code: Exclude<keyof typeof errorMessages, 'not_all_saved'>;
  message: string;
};

/** What a checked file holds, as it arrives. */
export type ImportSummary = JSONParsed<Summary>;
