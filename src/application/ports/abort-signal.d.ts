/*
 * Every runtime has these, but the domain and application compile without the types
 * of any runtime. Only what a use case may rely on is declared; the adapters and the
 * entry points see each runtime's own, fuller types.
 */
interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  throwIfAborted(): void;
}

declare const AbortSignal: { abort(reason?: unknown): AbortSignal };

declare class AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}
