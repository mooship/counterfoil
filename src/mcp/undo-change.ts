import { z } from 'zod';
import { undoChange } from '#application/undo-change.ts';
import { undoChangeSchema, undoSchema } from '#domain/undo-change.ts';
import { defineWriteTool, keyField } from './write.ts';

const { changeId } = undoChangeSchema.shape;

export const undoChangeTool = defineWriteTool({
  name: 'undo_change',
  title: 'Undo a change',
  description: [
    'Puts back what one write changed, whoever made it: you, another app or the owner. Everything that was written together goes back together. Use it if the owner asks, or for a mistake that you have just made, and tell them.',
    'It is refused if something newer depends on that write. A move on the watchlist is also refused while a newer move stands, so undo the newest first. An undo is a write too, so undoing it brings the change back.',
    'Send the writeId that a tool gave you, or a changeId from list_changes, and not both.',
  ].join('\n'),
  input: z
    .strictObject({
      ...keyField,
      changeId: changeId.optional(),
      writeId: changeId.optional(),
    })
    .refine((asked) => (asked.changeId === undefined) !== (asked.writeId === undefined), {
      path: ['changeId'],
      error: 'An undo is of one change or one write',
    }),
  fields: {
    changeId: 'From list_changes. Everything written together with it is undone.',
    writeId: 'From the answer to a write, or from list_changes.',
  },
  isDestructive: true,
  isUndo: true,
  write: (ports, asked, sender) => undoChange(ports, undoSchema.parse(asked), sender),
});
