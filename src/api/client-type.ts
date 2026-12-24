import type { errorMessages } from '#application/error.ts';
import type { libraryRoutes } from './library/routes.ts';

/*
 * All that the client may know of the server: types only, worked out from the routes, so
 * that nothing of the server is ever in what a browser loads.
 */

/** Everything under /api that is about the library. */
export type Api = ReturnType<typeof libraryRoutes>;

/** What any request may be refused with, before its route is reached or if the server fails. */
export type ApiError = {
  code: Exclude<keyof typeof errorMessages, 'not_all_saved'>;
  message: string;
};
