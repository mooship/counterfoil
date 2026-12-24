import { Hono } from 'hono';
import { addTitle } from '#application/add-title.ts';
import type { Sender } from '#application/answer-request.ts';
import { creditsOf } from '#application/credits.ts';
import { deleteViewing } from '#application/delete-viewing.ts';
import { findInCatalogues } from '#application/find-in-catalogues.ts';
import { linkTitle } from '#application/link-title.ts';
import { type LogPorts, logViewings } from '#application/log-viewings.ts';
import type { CatalogueProvider } from '#application/ports/catalogue-provider.ts';
import type { Page } from '#application/ports/page.ts';
import type { Taste } from '#application/ports/taste.ts';
import { readTasteProfile } from '#application/read-taste-profile.ts';
import { resolveSuggestions } from '#application/resolve-suggestions.ts';
import { setTasteRule } from '#application/set-taste-rule.ts';
import { type UndoPorts, undoChange } from '#application/undo-change.ts';
import { updateStubs } from '#application/update-stubs.ts';
import { addTitleSchema } from '#domain/add-title.ts';
import { catalogueQuerySchema, linkTitleSchema, type ProviderId } from '#domain/catalogue.ts';
import { deleteViewingSchema } from '#domain/delete-viewing.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { cursorText, pageInAddressSchema } from '#domain/page.ts';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import { setTasteRuleSchema } from '#domain/set-taste-rule.ts';
import { listStubsSchema } from '#domain/stub-filter.ts';
import { tasteRulesInAddressSchema } from '#domain/taste-rule.ts';
import { undoSchema } from '#domain/undo-change.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import type { ApiEnvironment } from '../failure.ts';
import { answerItems, answerLink, refused } from './answer.ts';
import { body, query, requestKey } from './input.ts';

export type LibraryPorts = UndoPorts &
  LogPorts & {
    taste: Taste;
    catalogues: Readonly<Record<ProviderId, CatalogueProvider>>;
  };

/** Apart from every connected app, each of which has a client ID, so that their keys never meet. */
const owner = { actor: 'owner', clientId: null, clientName: null } as const satisfies Sender;

const ownerWith = ({ key }: { key: string }): Sender => ({ ...owner, key });

const pageOf = <Item>({ items, next }: Page<Item>) => ({ items, next: cursorText(next) });

/**
 * The library, for the owner's own app. `createApi` guards every route with the session
 * and the origin. A search is a POST, because what is looked for must not be in an address.
 */
export function libraryRoutes(ports: LibraryPorts) {
  const { library, taste, changeLog, catalogues } = ports;
  return new Hono<ApiEnvironment>()
    .post('/catalogue/search', body(catalogueQuerySchema), async (context) => {
      const { signal } = context.req.raw;
      // In the order in which they are believed, where they differ.
      const providers = [catalogues.wikidata, catalogues.tvmaze];
      const found = await findInCatalogues(
        { library, catalogues: providers },
        context.req.valid('json'),
        signal,
      );
      return context.json(found, 200);
    })
    .post('/stubs/search', body(listStubsSchema), async (context) => {
      const { limit, after, ...filter } = context.req.valid('json');
      return context.json(pageOf(await library.listStubs(filter, { limit, after })), 200);
    })
    .patch('/stubs', requestKey, body(updateStubsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await updateStubs(ports, context.req.valid('json'), sender));
    })
    .post('/titles', requestKey, body(addTitleSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await addTitle(ports, context.req.valid('json'), sender));
    })
    .post('/titles/link', body(linkTitleSchema), async (context) => {
      const { provider, ...link } = context.req.valid('json');
      // It takes no key, as a title that is linked already is left as it is.
      const result = await linkTitle(
        { ...ports, catalogue: catalogues[provider] },
        { ...link, actor: owner.actor, clientName: owner.clientName },
        context.req.raw.signal,
      );
      return answerLink(context, result);
    })
    .get('/titles/:id', async (context) => {
      const [entry] = await library.findEntries([context.req.param('id')]);
      if (!entry) return refused(context, 'not_found');
      return context.json({ ...entry, credits: creditsOf(entry.title) }, 200);
    })
    .get('/viewings', query(pageInAddressSchema), async (context) =>
      context.json(pageOf(await library.listViewings(context.req.valid('query'))), 200),
    )
    .post('/viewings', requestKey, body(logViewingsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await logViewings(ports, context.req.valid('json'), sender));
    })
    .delete('/viewings', requestKey, body(deleteViewingSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await deleteViewing(ports, context.req.valid('json'), sender));
    })
    .get('/suggestions/open', query(pageInAddressSchema), async (context) =>
      context.json(pageOf(await taste.listSuggestions('open', context.req.valid('query'))), 200),
    )
    .patch('/suggestions', requestKey, body(resolveSuggestionsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      const input = context.req.valid('json');
      return answerItems(context, await resolveSuggestions(ports, input, sender));
    })
    .get('/taste-profile', async (context) => context.json(await readTasteProfile(ports), 200))
    .get('/taste-rules', query(tasteRulesInAddressSchema), async (context) => {
      const { active, ...page } = context.req.valid('query');
      return context.json(pageOf(await taste.listTasteRules({ active }, page)), 200);
    })
    .post('/taste-rules', requestKey, body(setTasteRuleSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await setTasteRule(ports, context.req.valid('json'), sender));
    })
    .get('/changes', query(pageInAddressSchema), async (context) =>
      context.json(pageOf(await changeLog.listChanges({}, context.req.valid('query'))), 200),
    )
    .post('/changes/undo', requestKey, body(undoSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'));
      return answerItems(context, await undoChange(ports, context.req.valid('json'), sender));
    });
}
