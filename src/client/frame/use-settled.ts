import { useEffect, useState } from 'react';

/** A value once it has stopped changing for a moment, for what is not to happen at every letter. */
export function useSettled(value: string, milliseconds: number): string {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), milliseconds);
    return () => clearTimeout(timer);
  }, [value, milliseconds]);

  return settled;
}
