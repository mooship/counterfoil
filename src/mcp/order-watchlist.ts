import { orderWatchlist } from '#application/order-watchlist.ts';
import { orderWatchlistSchema } from '#domain/order-watchlist.ts';
import { defineWriteTool, keyField } from './write.ts';

export const orderWatchlistTool = defineWriteTool({
  name: 'order_watchlist',
  title: 'Order the watchlist',
  description: [
    'Puts titles of the watchlist in order, only as the owner asked. The titles sent go in the order given, after the title in `after`, or at the top without it, where the first is next up. All others keep their order. It is one change, which undo_change takes back while no newer move of the watchlist stands.',
    'Read the order first with search_library and the status want alone. To sort the whole list, read every page, agree the order with the owner, and send it 25 at a time, each request with `after` set to the last title of the one before. To take that back, undo the newest change first. A new title joins at the end by itself.',
  ].join('\n'),
  input: orderWatchlistSchema.safeExtend(keyField),
  fields: {
    titleIds: 'Titles of the watchlist, each once, in the order they are to have.',
    after: 'The title that they are to follow, which is not one of them. Leave it out for the top.',
  },
  isDestructive: true,
  write: orderWatchlist,
  titleIdsIn: ({ titleIds }) => titleIds,
});
