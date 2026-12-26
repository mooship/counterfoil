import {
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
  useQueryClient,
} from '@tanstack/react-query';
import { useRef } from 'react';
import { RequestFailed } from '../sign-in/requests.ts';
import { api, ask } from './api.ts';
import { answered, sessionQuery } from './queries.ts';
import { messageFor } from './refusals.ts';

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

/** After a write that can have changed anything. What is on the screen is asked for again now. */
export const refreshLibrary = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0],
  });

/** These say nothing of whether the write was done, so it may be sent again as the same one. */
const undecided = new Set<string>(['unreachable', 'bad_answer', 'internal']);

/**
 * Sends a write with a key, so that one whose answer was lost is not done twice when the owner
 * tries again. Once the server has decided, done or refused, the library is read again.
 */
export function useWrite() {
  const client = useQueryClient();
  const last = useRef<{ request: string; key: string }>(null);

  return async function write<Reply extends { json(): Promise<unknown> }>(
    request: object,
    send: (header: { 'Idempotency-Key': string }) => Promise<Reply>,
  ) {
    const text = JSON.stringify(request);
    if (last.current?.request !== text) last.current = { request: text, key: crypto.randomUUID() };
    const answer = await ask(send({ 'Idempotency-Key': last.current.key }));
    const code = answer.ok ? undefined : (answer.error as { code: string }).code;
    if (code === undefined || !undecided.has(code)) {
      last.current = null;
      await refreshLibrary(client);
    }
    return answer;
  };
}

/** For an answer that is needed. A refusal is thrown in the words of this app. */
export function refusalOf(error: unknown): RequestFailed {
  const refusal = error as { code: string; message: string };
  return new RequestFailed({ ...refusal, message: messageFor(refusal) });
}
