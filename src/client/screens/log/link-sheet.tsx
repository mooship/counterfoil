import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { MAX_SEARCH_LENGTH } from '#domain/bounds.ts';
import { Sheet } from '../../components/sheet.tsx';
import { TextField } from '../../components/text-field.tsx';
import { visuallyHidden } from '../../design/visually-hidden.css.ts';
import { useSaved } from '../../frame/page-context.ts';
import { useSettled } from '../../frame/use-settled.ts';
import { m } from '../../paraglide/messages.js';
import { refreshLibrary } from '../../server/after-write.ts';
import { api } from '../../server/api.ts';
import {
  type CatalogueMatch,
  catalogueQuery,
  type TitleEntry,
  titleQuery,
} from '../../server/later-queries.ts';
import { isUndecided, useWrite } from '../../server/write.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { useIsOnline } from '../../states/states.tsx';
import * as page from '../title.css.ts';
import { firstField } from './foot.tsx';
import * as styles from './log.css.ts';
import { refused } from './save.ts';
import { isAskingAgain, Match, SearchAgain } from './title-search.tsx';

/** As in the form that adds a title. */
const ASK_AFTER = 350;
const MOST_FOUND = 8;

/** Why a match was refused, where the form that adds a title would say something else. */
const refusals: Record<string, () => string> = {
  kind_differs: m.refused_link_kind,
  already_linked: m.refused_link_linked,
  imdb_differs: m.refused_link_imdb,
  catalogue_failed: m.refused_link_failed,
  record_not_found: m.refused_link_gone,
};

type Refusal = {
  code: string;
  current?: { entity: string; record: { id: string; name: string } }[];
};

/** Finds the catalogue record of a title that was typed by hand. */
export function LinkSheet({
  sheet,
  entry,
  wait,
  returnFocus,
}: {
  sheet: { open: boolean; onOpenChange: (open: boolean) => void };
  entry: TitleEntry | undefined;
  /** Said in place of the search while the title is still to be read. */
  wait: ReactNode;
  returnFocus?: (() => HTMLElement | null) | undefined;
}) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet
      open={sheet.open}
      onOpenChange={sheet.onOpenChange}
      title={m.link_open()}
      closeLabel={m.close()}
      initialFocus={() => firstField(body.current)}
      {...(returnFocus && { returnFocus })}
    >
      {wait ??
        (entry && (
          <div ref={body} className={styles.searching}>
            <Search
              title={entry.title}
              isOpen={sheet.open}
              onDone={() => sheet.onOpenChange(false)}
            />
          </div>
        ))}
    </Sheet>
  );
}

function Search({
  title: { id: titleId, name, kind },
  isOpen,
  onDone,
}: {
  title: TitleEntry['title'];
  isOpen: boolean;
  onDone: () => void;
}) {
  // A name can be longer than a search, and is then cut, between two characters.
  const [text, setText] = useState(() =>
    name.slice(0, MAX_SEARCH_LENGTH).replace(/[\uD800-\uDBFF]$/, ''),
  );
  const isShowing = useRef(true);
  useEffect(() => {
    isShowing.current = true;
    return () => {
      isShowing.current = false;
    };
  }, []);
  const words = text.trim();
  const asked = useSettled(words, ASK_AFTER);
  /** The other title in the library that the chosen match belongs to. */
  const [holder, setHolder] = useState<{ id: string; name: string }>();
  /** Matched, with the sheet on its way out. */
  const [isDone, setDone] = useState(false);
  const isOnline = useIsOnline();
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt, clear } = useAttempt();
  const catalogues = useQuery({
    ...catalogueQuery(asked, kind),
    // Not from the press on, or the write would wait for the search that it makes stale.
    enabled: isOpen && !isPending && !isDone && asked !== '',
  });

  const isAsking = words !== asked || catalogues.isFetching;
  const answer = words === asked ? catalogues.data : undefined;
  const matches = (answer?.matches ?? [])
    .filter((match) => match.kind === kind)
    .slice(0, MOST_FOUND);
  const failed = answer?.failures.length ?? 0;
  const hasFailed = !isAsking && catalogues.isError;

  const state = isPending
    ? m.link_working()
    : words === ''
      ? ''
      : !isOnline
        ? // A press that failed for it has said so, and once is enough.
          failure
          ? ''
          : m.link_offline()
        : isAsking
          ? m.catalogues_searching()
          : hasFailed || (failed > 0 && matches.length === 0)
            ? m.link_down()
            : failed > 0
              ? m.catalogues_partial()
              : answer && matches.length === 0
                ? kind === 'film'
                  ? m.link_no_film()
                  : m.link_no_series()
                : '';
  const found = useSettled(
    // None found is no count of what there is, while a catalogue has not answered.
    words && answer && (matches.length > 0 || failed === 0)
      ? m.catalogues_found({ count: matches.length })
      : '',
    ASK_AFTER,
  );

  function link(match: CatalogueMatch) {
    setHolder(undefined);
    attempt(async () => {
      const other = match.held?.titleId;
      if (other && other !== titleId) {
        // Offline it fails and is said, where it would otherwise wait.
        const read = await client
          .fetchQuery({ ...titleQuery(other), networkMode: 'always' })
          // In the words that the read failed with, where anything else is only "went wrong".
          .catch(({ message }: Error) => {
            throw new RequestFailed({ message });
          });
        return setHolder({ id: other, name: read.title.name });
      }
      const json = { titleId, records: match.records };
      const answered = await write(
        json,
        (header) => api.titles.link.$post({ json, header }),
        titleId,
      );
      if (!answered.ok) {
        const { code, current } = answered.error as Refusal;
        const held = current?.find((each) => each.entity === 'title')?.record;
        if (code === 'held_by_another' && held) {
          return setHolder({ id: held.id, name: held.name });
        }
        // It may have been done, so the page is read again to show how it stands.
        if (isUndecided(answered.error)) void refreshLibrary(client, titleId);
        const own = Object.hasOwn(refusals, code) ? refusals[code] : undefined;
        throw own ? new RequestFailed({ code, message: own() }) : refused(answered.error);
      }
      const { writeId, outcome } = answered.value;
      const message = outcome === 'unchanged' ? m.link_unchanged : m.link_done;
      say({ message: message({ name }), writeIds: writeId ? [writeId] : [] });
      setDone(true);
      // Another sheet may have taken this one's place, and would be the one to close.
      if (isShowing.current) onDone();
    });
  }

  // Widened, because the router's types know only the addresses that are written out.
  const address: string = `/titles/${holder?.id}`;
  return (
    <div className={styles.search}>
      <p>{m.link_intro()}</p>
      <TextField
        label={m.title_field()}
        name="title"
        autoComplete="off"
        maxLength={MAX_SEARCH_LENGTH}
        value={text}
        onValueChange={(next) => {
          setText(next);
          setHolder(undefined);
          clear();
        }}
      />
      <p role="status" className={styles.quiet}>
        {state}
      </p>
      <p role="alert" className={styles.failure}>
        {holder ? m.link_held({ name: holder.name }) : failure?.message}
      </p>
      {holder && (
        <Link
          to={address}
          // In place of the sheet, so that Back does not open it again.
          replace
          state={({ from }) => ({ from })}
          className={page.link}
        >
          {m.link_held_open({ name: holder.name })}
        </Link>
      )}
      {isOnline && (catalogues.isError || failed > 0 || isAskingAgain(catalogues)) && (
        <SearchAgain isPending={catalogues.isFetching} onPress={() => catalogues.refetch()} />
      )}
      {matches.length > 0 && (
        <ul className={styles.rows}>
          {matches.map((match) => (
            <Match
              key={match.records.map(({ externalId }) => externalId).join(' ')}
              match={match}
              onPress={() => !isPending && link(match)}
            />
          ))}
        </ul>
      )}
      <p role="status" className={visuallyHidden}>
        {found}
      </p>
    </div>
  );
}
