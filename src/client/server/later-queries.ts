/*
 * The queries of what is fetched later than the library. Apart from queries.ts, so that the
 * first load has none of them.
 */
import { queryOptions } from '@tanstack/react-query';
import { api, ask } from './api.ts';
import { answered } from './queries.ts';

export const labelsQuery = queryOptions({
  queryKey: ['stubs', 'labels'],
  queryFn: () => answered(ask(api.stubs.labels.$get())),
});

const readTitle = (id: string) =>
  // Encoded, so that no ID can lead to another address of the server.
  answered(ask(api.titles[':id'].$get({ param: { id: encodeURIComponent(id) } })));

export type TitleEntry = Awaited<ReturnType<typeof readTitle>>;

export const titleQuery = (id: string) =>
  queryOptions({ queryKey: ['titles', id], queryFn: () => readTitle(id) });

/**
 * What the catalogues have by a name. The name is part of the key, so like a search these
 * answers stay in memory.
 */
export const catalogueQuery = (text: string, kind?: 'film' | 'series') =>
  queryOptions({
    queryKey: ['catalogue', text, kind],
    queryFn: ({ signal }) => {
      const json = { text, ...(kind && { kind }) };
      return answered(ask(api.catalogue.search.$post({ json }, { init: { signal } })));
    },
    // An answer that a catalogue is missing from is not kept, or it would outlast the failure.
    staleTime: ({ state }) => (state.data?.failures.length ? 0 : 5 * 60 * 1000),
    gcTime: 5 * 60 * 1000,
  });

export type CatalogueMatch = Awaited<
  ReturnType<NonNullable<ReturnType<typeof catalogueQuery>['queryFn']>>
>['matches'][number];
