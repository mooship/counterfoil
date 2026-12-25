import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MAX_SEARCH_LENGTH } from '#domain/bounds.ts';
import { Button } from '../components/button.tsx';
import { Sheet } from '../components/sheet.tsx';
import { TextField } from '../components/text-field.tsx';
import { useSaved } from '../frame/page-context.ts';
import { useSettled } from '../frame/use-settled.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { m } from '../paraglide/messages.js';
import { api } from '../server/api.ts';
import { type CatalogueMatch, catalogueQuery, type TitleEntry } from '../server/queries.ts';
import { messageFor } from '../server/refusals.ts';
import { useWrite } from '../server/settings.ts';
import { refreshLibrary } from '../server/write.ts';
import { RequestFailed } from '../sign-in/requests.ts';
import { useAttempt } from '../sign-in/use-attempt.ts';
import { useIsOnline } from '../states/states.tsx';
import * as styles from './log/log.css.ts';
import { Match } from './log/match.tsx';

const ASK_AFTER = 350;
const MOST_FOUND = 8;

const words: Record<string, () => string> = {
  kind_differs: m.refused_link_kind,
  already_linked: m.refused_link_linked,
  held_by_another: m.refused_link_held,
  imdb_differs: m.refused_link_imdb,
  catalogue_failed: m.refused_link_failed,
  record_not_found: m.refused_link_gone,
};

function refused(error: { code: string; message: string }) {
  const message = words[error.code]?.() ?? messageFor(error);
  return new RequestFailed({ code: error.code, message });
}

/** For a title that was typed by hand, as offline there was no other way. */
export function LinkTitle({ title }: { title: TitleEntry['title'] }) {
  const sheet = useSheet('link');
  return (
    <div>
      <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
        {m.link_open()}
      </Button>
      <Sheet {...sheet} title={m.link_heading()} closeLabel={m.close()}>
        <Search title={title} onDone={() => sheet.onOpenChange(false)} />
      </Sheet>
    </div>
  );
}

function Search({ title, onDone }: { title: TitleEntry['title']; onDone: () => void }) {
  const { id: titleId, name, kind, year, endYear } = title;
  const [text, setText] = useState(name);
  const asked = useSettled(text.trim(), ASK_AFTER);
  const isOnline = useIsOnline();
  const catalogues = useQuery({ ...catalogueQuery(asked), enabled: asked.length > 1 });
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();
  const matches = (catalogues.data?.matches ?? [])
    .filter((match) => match.kind === kind && !match.held)
    .slice(0, MOST_FOUND);

  function link({ records }: CatalogueMatch) {
    attempt(async () => {
      const writeIds: string[] = [];
      for (const { provider, externalId } of records) {
        const json = { titleId, provider, externalId };
        const answer = await write(json, (header) => api.titles.link.$post({ json, header }));
        if (answer.ok) {
          if (answer.value.writeId) writeIds.unshift(answer.value.writeId);
        } else if (writeIds.length === 0) {
          throw refused(answer.error as { code: string; message: string });
        } else break;
      }
      await refreshLibrary(client);
      const about = { titleId, name, kind, year, endYear };
      say({ message: m.link_done({ name }), writeIds, about });
      onDone();
    });
  }

  const state = isPending
    ? m.linking()
    : !isOnline
      ? m.link_offline()
      : catalogues.isFetching
        ? m.catalogues_searching()
        : catalogues.isError
          ? m.catalogues_down()
          : catalogues.data && matches.length === 0
            ? m.link_none()
            : '';
  return (
    <div className={styles.search}>
      <p>{m.link_intro()}</p>
      <TextField
        label={m.title_field()}
        name="link"
        autoComplete="off"
        maxLength={MAX_SEARCH_LENGTH}
        value={text}
        onValueChange={setText}
      />
      <p role="status" className={styles.quiet}>
        {state}
      </p>
      <p role="alert" className={styles.failure}>
        {failure?.message}
      </p>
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
    </div>
  );
}
