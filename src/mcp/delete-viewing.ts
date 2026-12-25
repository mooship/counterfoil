import { deleteViewing } from '#application/delete-viewing.ts';
import { deleteViewingSchema } from '#domain/delete-viewing.ts';
import { defineWriteTool, keyField } from './write.ts';

export const deleteViewingTool = defineWriteTool({
  name: 'delete_viewing',
  title: 'Delete a viewing',
  description: [
    'Removes one viewing that was logged by mistake, with its rating and reaction. Use it only if the owner says that this viewing is wrong. If more than one could be meant, ask the owner which.',
    'Read the title with get_stub first, for the viewingId and the stub. The status and overall rating stay as they are.',
    'To take back what you have just logged, use undo_change with its writeId, which puts the status back too.',
  ].join('\n'),
  // Whoever deletes has read the title, so it is asked how that was.
  input: deleteViewingSchema.extend({
    ...keyField,
    seen: deleteViewingSchema.shape.seen.unwrap(),
  }),
  fields: {
    viewingId: 'From get_stub or log_viewings.',
    seen: 'The stub of the title as you last read it.',
    id: 'The stubId.',
    version: 'The version that came with it.',
  },
  isDestructive: true,
  write: deleteViewing,
});
