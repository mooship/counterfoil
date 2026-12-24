import { useState, useTransition } from 'react';
import { explain } from './requests.ts';

/** Runs one request at a time, and keeps what to say if it fails. */
export function useAttempt() {
  const [failure, setFailure] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function attempt(request: () => Promise<void>) {
    if (isPending) return;
    startTransition(async () => {
      setFailure(undefined);
      try {
        await request();
      } catch (error) {
        setFailure(explain(error));
      }
    });
  }

  return { failure, isPending, attempt };
}
