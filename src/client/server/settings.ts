import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { api, ask } from './api.ts';
import { answered } from './queries.ts';

const firstPage = null as string | null;

/** Where a list goes on from, in an address. */
const from = (after: string | null) => ({ query: after === null ? {} : { after } });

export const preferencesQuery = queryOptions({
  queryKey: ['preferences'],
  queryFn: () => answered(ask(api.preferences.$get())),
});

/** Whether a file can be imported, and whether one is left over from before. */
export const importStateQuery = queryOptions({
  queryKey: ['import'],
  queryFn: () => answered(ask(api.import.$get())),
});

export const aboutQuery = queryOptions({
  queryKey: ['about'],
  queryFn: () => answered(ask(api.about.$get())),
});

export const appsQuery = queryOptions({
  queryKey: ['connected-apps'],
  queryFn: async () => (await answered(ask(api['connected-apps'].$get()))).connectedApps,
});

export const passkeysQuery = queryOptions({
  queryKey: ['passkeys'],
  queryFn: async () => (await answered(ask(api.passkeys.$get()))).passkeys,
});

export const sessionsQuery = queryOptions({
  queryKey: ['sessions'],
  queryFn: async () => (await answered(ask(api.sessions.$get()))).sessions,
});

/** As many as can be active come in one page. */
export const activeRulesQuery = queryOptions({
  queryKey: ['taste-rules', 'active'],
  queryFn: async () => (await answered(ask(api['taste-rules'].$get({ query: {} })))).items,
});

export const inactiveRulesQuery = infiniteQueryOptions({
  queryKey: ['taste-rules', 'inactive'],
  queryFn: ({ pageParam: after }) => {
    const { query } = from(after);
    return answered(ask(api['taste-rules'].$get({ query: { ...query, active: 'false' } })));
  },
  initialPageParam: firstPage,
  getNextPageParam: ({ next }) => next,
});

const readChanges = (after: string | null) => answered(ask(api.changes.$get(from(after))));

export type ListedChange = Awaited<ReturnType<typeof readChanges>>['items'][number];
export type TasteRule = Awaited<ReturnType<NonNullable<typeof activeRulesQuery.queryFn>>>[number];

export const changesQuery = infiniteQueryOptions({
  queryKey: ['changes'],
  queryFn: ({ pageParam }) => readChanges(pageParam),
  initialPageParam: firstPage,
  getNextPageParam: ({ next }) => next,
});
