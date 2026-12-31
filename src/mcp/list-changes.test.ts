import { expect, test } from 'vitest';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import { FIND_RECORD } from '#domain/change.ts';
import { listChangesTool } from './list-changes.ts';

test('a record that the scheduled job found is said to be its own, and not the owner’s', async () => {
  const library = createTestLibrary();
  const title = await library.addTitle();
  const after = { ...title, originalName: 'Le Phare de Papier' };
  const at = library.ports.now();
  await library.ports.library.save([
    {
      changes: [
        {
          id: library.newId(),
          actor: 'owner',
          clientId: null,
          clientName: null,
          operation: FIND_RECORD,
          createdAt: at,
          entity: 'title',
          before: title,
          after,
        },
      ],
    },
  ]);

  const caller = { app: { scopes: ['library:read' as const] }, note: () => {} };
  const answer = await listChangesTool.call(
    library.ports as unknown as Parameters<typeof listChangesTool.call>[0],
    caller as unknown as Parameters<typeof listChangesTool.call>[1],
    { limit: 1 },
    new AbortController().signal,
  );

  expect(answer.structuredContent).toMatchObject({
    items: [{ operation: FIND_RECORD, clientName: 'Counterfoil' }],
  });
  // As version 1.0.0 published it. Assistants that connected then still hold answers to this.
  const { items } = answer.structuredContent as { items: { actor: string }[] };
  expect(items.map(({ actor }) => actor)).toEqual(['owner']);
});
