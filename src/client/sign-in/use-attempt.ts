import { useState } from 'react';
import { explain, type Failure } from './requests.ts';

/** Runs a request, and keeps what to say if it fails. A pending `Button` is what stops a second one. */
export function useAttempt() {
  const [failure, setFailure] = useState<Failure>();
  // Not a transition: React ends none that waits before all of them have, so that one long
  // request would keep every other button on the page pending.
  const [isPending, setIsPending] = useState(false);

  async function attempt(request: () => Promise<void>) {
    // At once, and not with the answer. The same words coming back are then announced again.
    setFailure(undefined);
    setIsPending(true);
    try {
      await request();
    } catch (error) {
      setFailure(explain(error));
    }
    setIsPending(false);
  }

  /** For when what failed is no longer what is on screen. */
  const clear = () => setFailure(undefined);

  return { failure, isPending, attempt, clear };
}
