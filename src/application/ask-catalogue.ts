import type { ProviderId } from '#domain/catalogue.ts';
import { CatalogueError, type CatalogueFailureReason } from './ports/catalogue-provider.ts';

export type CatalogueAnswer<Value> =
  | { ok: true; value: Value }
  | {
      ok: false;
      problem: 'provider_failed';
      provider: ProviderId;
      reason: CatalogueFailureReason;
      isBlocked: boolean;
    };

/** Turns a provider's failure into a result that names it. Anything else is a bug, and throws. */
export async function askCatalogue<Value>(
  question: () => Promise<Value>,
): Promise<CatalogueAnswer<Value>> {
  try {
    return { ok: true, value: await question() };
  } catch (error) {
    if (!(error instanceof CatalogueError)) throw error;
    return {
      ok: false,
      problem: 'provider_failed',
      provider: error.provider,
      reason: error.reason,
      isBlocked: error.isBlocked,
    };
  }
}
