import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useDeferredValue, useId } from 'react';
import { MAX_SEARCH_LENGTH } from '#domain/bounds.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Button } from '../../components/button.tsx';
import { StubRow } from '../../components/stub-row.tsx';
import { TextField } from '../../components/text-field.tsx';
import { visuallyHidden } from '../../design/visually-hidden.css.ts';
import { useSettled } from '../../frame/use-settled.ts';
import { entryOf, withPending } from '../../offline/pending.ts';
import { useQueue } from '../../offline/queue.ts';
import { m } from '../../paraglide/messages.js';
import { searchStubs, unite } from '../../search/search-stubs.ts';
import {
  type CatalogueMatch,
  catalogueQuery,
  type ListedStub,
  searchQuery,
  stubsQuery,
} from '../../server/queries.ts';
import { useIsOnline } from '../../states/states.tsx';
import { detailsOf, ratingOf, statuses } from '../stub-face.ts';
import * as styles from './log.css.ts';
import { Match } from './match.tsx';
import type { Known } from './values.ts';

/** How long typing has to pause before the server and the catalogues are asked. */
const ASK_AFTER = 350;
/** More would push the catalogues' answers out of reach. */
const MOST_HELD = 5;
const MOST_FOUND = 8;

/** What was typed offline, which is not in the library yet and can be logged again. */
function useAdding(words: string): Known[] {
  const queue = useQueue();
  if (words === '') return [];
  return queue
    .filter(({ kind }) => kind === 'add' || kind === 'match')
    .filter(({ about }) => about.name.toLowerCase().includes(words.toLowerCase()))
    .map(({ about }) => withPending(entryOf(about), queue));
}

/**
 * The library's own titles come first and at once, from what is on the device. The server
 * completes them, and the catalogues answer under their own heading.
 */
function useMatches(text: string) {
  const words = useDeferredValue(text).trim();
  const asked = useSettled(text.trim(), ASK_AFTER);
  const library = useInfiniteQuery(stubsQuery);
  const found = useInfiniteQuery({ ...searchQuery({ text: asked }), enabled: asked !== '' });
  // A letter alone finds too much to be worth asking the catalogues for.
  const worthAsking = asked.length > 1;
  const catalogues = useQuery({ ...catalogueQuery(asked), enabled: worthAsking });
  const isSettled = asked === words;

  const loaded = library.data?.pages.flatMap((page) => page.items) ?? [];
  const fromServer =
    isSettled && !found.isPlaceholderData
      ? (found.data?.pages.flatMap((page) => page.items) ?? [])
      : [];
  const adding = useAdding(words);
  const held: Known[] =
    words === ''
      ? []
      : [...adding, ...searchStubs(unite<ListedStub>(loaded, fromServer), { text: words })].slice(
          0,
          MOST_HELD,
        );

  return {
    words,
    held,
    catalogues,
    isAsking: words.length > 1 && (!isSettled || catalogues.isFetching),
    answer: worthAsking && isSettled && !catalogues.isFetching ? catalogues.data : undefined,
    hasFailed: worthAsking && isSettled && !catalogues.isFetching && catalogues.isError,
  };
}

export function TitleSearch({
  text,
  onText,
  onHeld,
  onMatch,
  onHand,
}: {
  text: string;
  onText: (text: string) => void;
  onHeld: (item: Known) => void;
  onMatch: (match: CatalogueMatch) => void;
  onHand: () => void;
}) {
  const { words, held, catalogues, isAsking, answer, hasFailed } = useMatches(text);
  const isOnline = useIsOnline();
  const heldId = useId();
  const foundId = useId();
  const ids = new Set(held.map(({ title }) => title.id));
  const matches = (answer?.matches ?? [])
    .filter((match) => !(match.held && ids.has(match.held.titleId)))
    .slice(0, MOST_FOUND);
  const failed = answer?.failures.length ?? 0;

  const state =
    words.length < 2
      ? ''
      : !isOnline && !answer
        ? m.catalogues_offline()
        : hasFailed
          ? m.catalogues_down()
          : isAsking
            ? m.catalogues_searching()
            : failed > 0
              ? matches.length > 0
                ? m.catalogues_partial()
                : m.catalogues_down()
              : answer && answer.matches.length === 0
                ? m.catalogues_nothing()
                : '';
  const said = useSettled(
    words && answer ? m.catalogues_found({ count: matches.length }) : '',
    ASK_AFTER,
  );

  return (
    <div className={styles.search}>
      <TextField
        label={m.title_field()}
        name="title"
        autoComplete="off"
        maxLength={MAX_SEARCH_LENGTH}
        value={text}
        onValueChange={onText}
        // The first of the library's own, which is the one that was most likely meant.
        onEnter={() => held[0] && onHeld(held[0])}
      />
      {held.length > 0 && (
        <section className={styles.group} aria-labelledby={heldId}>
          <h3 id={heldId} className={styles.heading}>
            {m.in_your_library()}
          </h3>
          <ul className={styles.rows}>
            {held.map((item) => (
              <li key={item.title.id}>
                <StubRow
                  isNarrow
                  name={item.title.name}
                  details={detailsOf(item.title)}
                  status={item.stub ? statuses[item.stub.status]() : m.status_none()}
                  rating={item.stub?.rating ? ratingOf(item.stub.rating) : undefined}
                  colour={item.stub?.colour ?? stubColourFor(item.title.id)}
                  headingLevel={3}
                  link={({ className, ...named }) => (
                    <button
                      type="button"
                      className={`${className} ${styles.press}`}
                      onClick={() => onHeld(item)}
                      {...named}
                    />
                  )}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {words.length > 1 && (
        <section className={styles.group} aria-labelledby={foundId}>
          <h3 id={foundId} className={styles.heading}>
            {m.in_catalogues()}
          </h3>
          <p role="status" className={styles.quiet}>
            {state}
          </p>
          {hasFailed && (
            <Button kind="quiet" onClick={() => catalogues.refetch()}>
              {m.try_again()}
            </Button>
          )}
          {matches.length > 0 && (
            <ul className={styles.rows}>
              {matches.map((match) => (
                <Match
                  key={match.records.map(({ externalId }) => externalId).join(' ')}
                  match={match}
                  onPress={() => onMatch(match)}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      <p role="status" className={visuallyHidden}>
        {said}
      </p>
      <Button kind="quiet" onClick={onHand}>
        {words ? m.add_by_hand_named({ name: words }) : m.add_by_hand()}
      </Button>
    </div>
  );
}
