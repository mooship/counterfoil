import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { refuse } from '#application/answer-request.ts';
import type { RefusalCode } from '#domain/item-reply.ts';
import type { ApiEnvironment } from '../failure.ts';
import { answerItem, answerItems } from './answer.ts';

/** Said twice on purpose: a status is a promise to the app, so a change must be meant. */
const expected: Record<RefusalCode, number> = {
  title_not_found: 404,
  viewing_not_found: 404,
  change_not_found: 404,
  suggestion_not_found: 404,
  rule_not_found: 404,
  record_not_found: 404,
  title_exists: 409,
  held_by_another: 409,
  already_linked: 409,
  kind_differs: 409,
  imdb_differs: 409,
  dismissed_before: 409,
  seen_before: 409,
  already_resolved: 409,
  too_many_rules: 409,
  conflict: 409,
  already_undone: 409,
  newer_change: 409,
  season_needed: 422,
  season_not_allowed: 422,
  seasons_missing: 409,
  seasons_old: 409,
  not_next_season: 409,
  date_in_future: 422,
  status_needed: 422,
  too_many_season_dates: 422,
  catalogue_failed: 502,
  not_on_watchlist: 409,
  too_many_to_move: 409,
};

test.each(Object.entries(expected) as [RefusalCode, number][])(
  '%s is answered with %i, alone and as a batch of one',
  async (code, status) => {
    const result = { ok: true, isRepeat: false, items: [refuse(code)] } as const;
    const app = new Hono<ApiEnvironment>()
      .get('/item', (context) => answerItem(context, { ...result, items: [...result.items] }))
      .get('/batch', (context) => answerItems(context, { ...result, items: [...result.items] }));

    for (const path of ['/item', '/batch']) {
      const response = await app.request(path);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: { code, message: expect.any(String), current: [], blockedBy: null },
      });
    }
  },
);
