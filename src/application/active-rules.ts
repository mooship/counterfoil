import { MAX_ACTIVE_RULES } from '#domain/taste-rule.ts';
import { MAX_PAGE_SIZE } from './ports/page.ts';
import type { Taste } from './ports/taste.ts';

/** The active rules, and whether as many more may become active. */
export async function activeRules(taste: Pick<Taste, 'listTasteRules'>) {
  const { items } = await taste.listTasteRules({ active: true }, { limit: MAX_PAGE_SIZE });
  return { items, hasRoomFor: (more: number) => items.length + more <= MAX_ACTIVE_RULES };
}
