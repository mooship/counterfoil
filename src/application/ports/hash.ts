/** Makes a short text that stands for a longer one, and that does not give it away. */
export type Hash = (text: string) => Promise<string>;
