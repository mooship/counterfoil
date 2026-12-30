import { useEffect, useState } from 'react';
import { SLOW_AFTER } from './use-fetched.ts';

/**
 * For what would move if it were drawn before what is above it: true until that is no longer
 * awaited, or an answer is slow to come, and never again after.
 */
export function useHeld(isAwaited: boolean): boolean {
  const [isOver, setOver] = useState(!isAwaited);
  if (!isOver && !isAwaited) setOver(true);
  useEffect(() => {
    const timer = setTimeout(() => setOver(true), SLOW_AFTER);
    return () => clearTimeout(timer);
  }, []);
  return !isOver;
}
