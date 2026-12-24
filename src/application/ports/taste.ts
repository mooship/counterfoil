import type { Suggestion, SuggestionOutcome } from '#domain/suggestion.ts';
import type { TasteRule } from '#domain/taste-rule.ts';
import type { Title } from '#domain/title.ts';
import type { Page, PageRequest } from './page.ts';

type ListedSuggestion = { title: Title; suggestion: Suggestion };

/** What was suggested and what the owner prefers. `Library.save` writes both. */
export type Taste = {
  /** One result for each ID, in the same order. */
  findSuggestions(ids: readonly string[]): Promise<(Suggestion | null)[]>;
  /** Last changed first. */
  listSuggestions(outcome: SuggestionOutcome, page: PageRequest): Promise<Page<ListedSuggestion>>;
  findTasteRule(id: string): Promise<TasteRule | null>;
  /** Newest first. */
  listTasteRules(filter: { active: boolean }, page: PageRequest): Promise<Page<TasteRule>>;
};
