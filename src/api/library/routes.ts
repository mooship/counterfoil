import { Hono } from 'hono';
import { addFromCatalogues } from '#application/add-from-catalogues.ts';
import { addTitle } from '#application/add-title.ts';
import type { Sender } from '#application/answer-request.ts';
import { deleteViewing } from '#application/delete-viewing.ts';
import { editViewing } from '#application/edit-viewing.ts';
import { findInCatalogues } from '#application/find-in-catalogues.ts';
import { finishSeason } from '#application/finish-season.ts';
import { type CataloguePorts, linkTitle } from '#application/link-title.ts';
import { listChanges } from '#application/list-changes.ts';
import { listNewSeasons } from '#application/list-new-seasons.ts';
import { listStubs } from '#application/list-stubs.ts';
import { logEverySeason } from '#application/log-every-season.ts';
import { type LogPorts, logViewings } from '#application/log-viewings.ts';
import { orderWatchlist } from '#application/order-watchlist.ts';
import type { Page } from '#application/ports/page.ts';
import type { Seasons } from '#application/ports/seasons.ts';
import type { Taste } from '#application/ports/taste.ts';
import { readListedStub } from '#application/read-listed-stub.ts';
import { readTitle } from '#application/read-title.ts';
import { resolveSuggestions } from '#application/resolve-suggestions.ts';
import { setTasteRule } from '#application/set-taste-rule.ts';
import { type UndoPorts, undoChange } from '#application/undo-change.ts';
import { updateStubs } from '#application/update-stubs.ts';
import { addTitleSchema } from '#domain/add-title.ts';
import {
  addFromCataloguesSchema,
  catalogueQuerySchema,
  linkTitleSchema,
} from '#domain/catalogue.ts';
import { deleteViewingSchema } from '#domain/delete-viewing.ts';
import { editViewingSchema } from '#domain/edit-viewing.ts';
import { finishSeasonSchema } from '#domain/finish-season.ts';
import { logEverySeasonSchema } from '#domain/log-every-season.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { orderWatchlistSchema } from '#domain/order-watchlist.ts';
import { cursorText, pageInAddressSchema } from '#domain/page.ts';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import { listNewSeasonsSchema } from '#domain/season.ts';
import { setTasteRuleSchema } from '#domain/set-taste-rule.ts';
import { searchStubsSchema } from '#domain/stub-filter.ts';
import { tasteRulesInAddressSchema } from '#domain/taste-rule.ts';
import { undoSchema } from '#domain/undo-change.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import type { ApiEnvironment } from '../failure.ts';
import { answerItem, answerItems, answerNoTitle } from './answer.ts';
import { body, noQuery, query, requestKey } from './input.ts';
import { shownChange, withShownTitle } from './shown.ts';

export type LibraryPorts = UndoPorts &
  LogPorts &
  CataloguePorts & { taste: Taste; seasons: Pick<Seasons, 'findSeasons' | 'findList' | 'listNew'> };

/** Apart from every connected app, each of which has a client ID, so that their keys never meet. */
const owner = { actor: 'owner', clientId: null, clientName: null } as const satisfies Omit<
  Sender,
  'begunAt'
>;

const ownerWith = ({ key }: { key: string }, begunAt: Date): Sender => ({
  ...owner,
  key,
  begunAt,
});

const pageOf = <Item, Shown>({ items, next }: Page<Item>, shown: (item: Item) => Shown) => ({
  items: items.map(shown),
  next: cursorText(next),
});
const asItIs = <Item>(item: Item) => item;

/**
 * The library, for the owner's own app. `createApi` guards every route with the session
 * and the origin. A search is a POST, because what is looked for must not be in an address.
 */
export function libraryRoutes(ports: LibraryPorts) {
  const { library, taste } = ports;
  return new Hono<ApiEnvironment>()
    .post('/catalogue/search', body(catalogueQuerySchema), async (context) => {
      const { signal } = context.req.raw;
      const found = await findInCatalogues(ports, context.req.valid('json'), signal);
      return context.json(found, 200);
    })
    .post('/stubs/search', body(searchStubsSchema), async (context) => {
      const page = await listStubs(ports, context.req.valid('json'));
      return context.json(pageOf(page, withShownTitle), 200);
    })
    .post('/new-seasons/search', body(listNewSeasonsSchema), async (context) => {
      const page = await listNewSeasons(ports, context.req.valid('json'));
      return context.json(pageOf(page, withShownTitle), 200);
    })
    .post('/watchlist/order', requestKey, body(orderWatchlistSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItems(context, await orderWatchlist(ports, context.req.valid('json'), sender));
    })
    .get('/stubs/labels', noQuery, async (context) =>
      context.json(await library.countLabels(), 200),
    )
    .patch('/stubs', requestKey, body(updateStubsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItems(context, await updateStubs(ports, context.req.valid('json'), sender));
    })
    .post('/titles', requestKey, body(addTitleSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await addTitle(ports, context.req.valid('json'), sender));
    })
    .post('/titles/from-catalogues', requestKey, body(addFromCataloguesSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      const { signal } = context.req.raw;
      const input = context.req.valid('json');
      return answerItem(context, await addFromCatalogues(ports, input, sender, signal));
    })
    .post('/titles/link', requestKey, body(linkTitleSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      const { signal } = context.req.raw;
      return answerItem(context, await linkTitle(ports, context.req.valid('json'), sender, signal));
    })
    .get('/titles/:id', noQuery, async (context) => {
      const read = await readTitle(ports, context.req.param('id'));
      if (!read) return answerNoTitle(context);
      return context.json(withShownTitle(read), 200);
    })
    .get('/titles/:id/listed', noQuery, async (context) => {
      const listed = await readListedStub(ports, context.req.param('id'));
      return context.json(listed && withShownTitle(listed), 200);
    })
    .post('/viewings/finished-season', requestKey, body(finishSeasonSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await finishSeason(ports, context.req.valid('json'), sender));
    })
    .post('/viewings/every-season', requestKey, body(logEverySeasonSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await logEverySeason(ports, context.req.valid('json'), sender));
    })
    .post('/viewings', requestKey, body(logViewingsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItems(context, await logViewings(ports, context.req.valid('json'), sender));
    })
    .patch('/viewings', requestKey, body(editViewingSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await editViewing(ports, context.req.valid('json'), sender));
    })
    .delete('/viewings', requestKey, body(deleteViewingSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await deleteViewing(ports, context.req.valid('json'), sender));
    })
    .get('/suggestions/open', query(pageInAddressSchema), async (context) => {
      const page = await taste.listSuggestions('open', context.req.valid('query'));
      return context.json(pageOf(page, withShownTitle), 200);
    })
    .patch('/suggestions', requestKey, body(resolveSuggestionsSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      const input = context.req.valid('json');
      return answerItems(context, await resolveSuggestions(ports, input, sender));
    })
    .get('/taste-rules', query(tasteRulesInAddressSchema), async (context) => {
      const { active, ...page } = context.req.valid('query');
      return context.json(pageOf(await taste.listTasteRules({ active }, page), asItIs), 200);
    })
    .post('/taste-rules', requestKey, body(setTasteRuleSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await setTasteRule(ports, context.req.valid('json'), sender));
    })
    .get('/changes', query(pageInAddressSchema), async (context) => {
      const page = await listChanges(ports, context.req.valid('query'));
      return context.json(pageOf(page, shownChange), 200);
    })
    .post('/changes/undo', requestKey, body(undoSchema), async (context) => {
      const sender = ownerWith(context.req.valid('header'), context.var.begunAt);
      return answerItem(context, await undoChange(ports, context.req.valid('json'), sender));
    });
}
