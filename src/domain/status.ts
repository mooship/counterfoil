import { z } from 'zod';
import type { TitleKind } from './title.ts';

export const statusSchema = z.enum(['want', 'watching', 'watched', 'paused', 'dropped']);
export type Status = z.infer<typeof statusSchema>;

/** Those of a title that the owner has seen something of, and has not given up. */
export const SEEN_STATUSES = ['watching', 'watched', 'paused'] as const satisfies Status[];

/**
 * Any status may follow any other. A finished season does not finish its series,
 * so a series becomes `watched` only when the caller says so.
 */
export function statusAfterViewing(viewing: {
  kind: TitleKind;
  completed: boolean;
  resultingStatus?: Status | undefined;
}): Status {
  if (viewing.resultingStatus) return viewing.resultingStatus;
  return viewing.kind === 'film' && viewing.completed ? 'watched' : 'watching';
}
