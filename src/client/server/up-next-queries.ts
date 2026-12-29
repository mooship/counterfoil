import { infiniteQueryOptions } from '@tanstack/react-query';
import { api, ask } from './api.ts';
import { answered, pagesOf, WATCHLIST_KEY } from './queries.ts';

/* What Up next shows. Apart from the other queries, so that it is fetched with its screen. */

const seasonsPage = (after: string | null) =>
  answered(ask(api['new-seasons'].search.$post({ json: { ...(after !== null && { after }) } })));

const suggestionsPage = (after: string | null) =>
  answered(ask(api.suggestions.open.$get({ query: { ...(after !== null && { after }) } })));

export type NewSeason = Awaited<ReturnType<typeof seasonsPage>>['items'][number];
export type Suggested = Awaited<ReturnType<typeof suggestionsPage>>['items'][number];

export const newSeasonsQuery = infiniteQueryOptions({
  queryKey: ['seasons', 'new'],
  queryFn: ({ pageParam }) => seasonsPage(pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: ({ next }) => next,
});

export const watchlistQuery = infiniteQueryOptions({
  queryKey: WATCHLIST_KEY,
  ...pagesOf({ statuses: ['want'] }),
});

export const suggestionsQuery = infiniteQueryOptions({
  queryKey: ['suggestions', 'open'],
  queryFn: ({ pageParam }) => suggestionsPage(pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: ({ next }) => next,
});
