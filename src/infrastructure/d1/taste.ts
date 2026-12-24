import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { pageSize, toPage } from '#application/ports/page.ts';
import type { Taste } from '#application/ports/taste.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { titleSchema } from '#domain/title.ts';
import { titleColumns, valuesOf } from './columns.ts';
import { withSafeErrors } from './safe-errors.ts';
import { suggestions, tasteRules, titles } from './schema.ts';

export function createD1Taste(d1: D1Database): Taste {
  const db = drizzle(d1);
  return withSafeErrors({
    async findSuggestions(ids) {
      const rows = await db
        .select()
        .from(suggestions)
        .where(inArray(suggestions.id, valuesOf(ids)));
      const found = new Map(rows.map((row) => [row.id, suggestionSchema.parse(row)]));
      return ids.map((id) => found.get(id) ?? null);
    },

    async listSuggestions(outcome, page) {
      const { after } = page;
      const size = pageSize(page);
      const rows = await db
        .select({ title: titleColumns, suggestion: suggestions })
        .from(suggestions)
        .crossJoin(titles)
        .where(
          and(
            eq(titles.id, suggestions.titleId),
            eq(suggestions.outcome, outcome),
            after &&
              sql`(${suggestions.updatedAt}, ${suggestions.id}) < (${after.sortedBy}, ${after.id})`,
          ),
        )
        .orderBy(desc(suggestions.updatedAt), desc(suggestions.id))
        .limit(size + 1);
      const items = rows.map(({ title, suggestion }) => ({
        title: titleSchema.parse(title),
        suggestion: suggestionSchema.parse(suggestion),
      }));
      return toPage(items, size, ({ suggestion }) => ({
        sortedBy: suggestion.updatedAt.getTime(),
        id: suggestion.id,
      }));
    },

    async findTasteRule(id) {
      const row = await db.select().from(tasteRules).where(eq(tasteRules.id, id)).get();
      return row ? tasteRuleSchema.parse(row) : null;
    },

    async listTasteRules({ active }, page) {
      const { after } = page;
      const size = pageSize(page);
      const rows = await db
        .select()
        .from(tasteRules)
        .where(
          and(
            eq(tasteRules.active, active),
            after &&
              sql`(${tasteRules.createdAt}, ${tasteRules.id}) < (${after.sortedBy}, ${after.id})`,
          ),
        )
        .orderBy(desc(tasteRules.createdAt), desc(tasteRules.id))
        .limit(size + 1);
      const rules = rows.map((row) => tasteRuleSchema.parse(row));
      return toPage(rules, size, ({ createdAt, id }) => ({ sortedBy: createdAt.getTime(), id }));
    },
  });
}
