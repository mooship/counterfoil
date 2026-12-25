import { useState, useTransition } from 'react';
import { explain, type Failure } from './requests.ts';

/** Runs a request, and keeps what to say if it fails. A pending `Button` is what stops a second one. */
export function useAttempt() {
  const [failure, setFailure] = useState<Failure>();
  const [isPending, startTransition] = useTransition();

  function attempt(request: () => Promise<void>) {
    // Outside the transition, so that it is gone at once. The same words coming back are then announced again.
    setFailure(undefined);
    startTransition(async () => {
      try {
        await request();
      } catch (error) {
        setFailure(explain(error));
      }
    });
  }

  /** For when what failed is no longer what is on screen. */
  const clear = () => setFailure(undefined);

  return { failure, isPending, attempt, clear };
}
