import { m } from '../paraglide/messages.js';

/** What clearing this device would lose. Not being able to say is not the same as nothing. */
export const unsentWords = (count: number, isKnown: boolean): string | false =>
  isKnown ? count > 0 && m.unsent_warning({ count }) : m.unsent_unknown();
