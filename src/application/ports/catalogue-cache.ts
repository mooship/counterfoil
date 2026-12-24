/**
 * Keeps what a catalogue answered, to spare its rate limit. It may forget anything at any
 * time, and may fail: whoever reads it must check what it gives back.
 */
export type CatalogueCache = {
  /** Undefined if nothing is kept under this key, or it has expired. */
  read(key: string): Promise<unknown>;
  /** The value must survive being written as JSON. */
  write(key: string, value: unknown, seconds: number): Promise<void>;
};
