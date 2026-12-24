import { z } from 'zod';

const MAX_BATCH_SIZE = 25;

export const batchOf = <Item extends z.ZodType>(item: Item) =>
  z.array(item).min(1).max(MAX_BATCH_SIZE);
