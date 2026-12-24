import { beforeEach, expect, test } from 'vitest';
import { setTasteRuleSchema } from '#domain/set-taste-rule.ts';
import { MAX_ACTIVE_RULES } from '#domain/taste-rule.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

const text = 'no superhero franchises';
const add = async () => {
  const { rule } = acceptedIn(await library.rule({ kind: 'avoid', text }));
  library.wait(1);
  if (!rule) throw new Error('There is no rule');
  return rule;
};
const stored = (id: string) => library.ports.taste.findTasteRule(id);
const lastChange = async () => (await library.changes())[0]?.id ?? '';

test('a rule is added, active, and can be undone', async () => {
  const rule = await add();

  expect(rule).toMatchObject({ kind: 'avoid', text, active: true });
  expect(await stored(rule.id)).toEqual(rule);
  await library.undo(await lastChange());
  expect(await stored(rule.id)).toBeNull();
});

test('adding a rule that is active already changes nothing', async () => {
  const rule = await add();

  const again = acceptedIn(await library.rule({ kind: 'avoid', text }));

  expect(again).toMatchObject({ outcome: 'unchanged', rule, writeId: null });
  expect(codesIn(await library.rule({ kind: 'prefer', text }))).toEqual(['saved']);
});

test('a rule is edited, deactivated and brought back, keeping what is left out', async () => {
  const rule = await add();

  const edited = acceptedIn(await library.rule({ id: rule.id, text: 'no sequels' }));
  expect(edited.rule).toMatchObject({ kind: 'avoid', text: 'no sequels', active: true });

  library.wait(1);
  const off = acceptedIn(await library.rule({ id: rule.id, active: false }));
  expect(off.rule).toMatchObject({ text: 'no sequels', active: false });
  expect(codesIn(await library.rule({ id: rule.id, active: false }))).toEqual(['unchanged']);

  await library.undo(await lastChange());
  expect(await stored(rule.id)).toEqual(edited.rule);
  expect(acceptedIn(await library.rule({ id: rule.id, kind: 'prefer' })).rule?.kind).toBe('prefer');
});

test('a rule that is not there is refused', async () => {
  expect(codesIn(await library.rule({ id: library.newId(), active: false }))).toEqual([
    'rule_not_found',
  ]);
});

test('an edit that loses a race is refused with the rule as it is', async () => {
  const rule = await add();
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await library.rule({ id: rule.id, active: false });
    return save(...writes);
  };

  expect(refusedIn(await library.rule({ id: rule.id, text: 'no sequels' }))).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'taste_rule', record: { active: false } }],
  });
});

test('a new rule needs a kind and text, and an edit something to change', () => {
  const isRead = (input: object) => setTasteRuleSchema.safeParse(input).success;
  const id = library.newId();

  expect(isRead({ kind: 'avoid', text })).toBe(true);
  expect(isRead({ id, active: false })).toBe(true);
  expect(isRead({ kind: 'avoid' })).toBe(false);
  expect(isRead({ text })).toBe(false);
  expect(isRead({ id })).toBe(false);
  expect(isRead({ kind: 'avoid', text: ' ' })).toBe(false);
  expect(isRead({ kind: 'avoid', text: 'x'.repeat(301) })).toBe(false);
});

test('no more rules are active than the profile gives, not even by undoing', async () => {
  const off = await add();
  await library.rule({ id: off.id, active: false });
  const deactivation = await lastChange();
  for (let place = 0; place < MAX_ACTIVE_RULES; place += 1) {
    library.wait(1);
    await library.rule({ kind: 'prefer', text: `${place}` });
  }

  const refused = [
    await library.rule({ kind: 'avoid', text: 'one too many' }),
    await library.rule({ id: off.id, active: true }),
    await library.undo(deactivation),
  ];

  expect(refused.flatMap(codesIn)).toEqual(Array(3).fill('too_many_rules'));
  expect(codesIn(await library.rule({ kind: 'avoid', text: 'kept', active: false }))).toEqual([
    'saved',
  ]);
  const active = await library.ports.taste.listTasteRules({ active: true }, { limit: 100 });
  expect(active.items).toHaveLength(MAX_ACTIVE_RULES);
  const [newest] = active.items;
  expect(codesIn(await library.rule({ id: newest?.id, text: 'edited' }))).toEqual(['saved']);
});

test('an edit of a rule that has changed since it was seen is refused', async () => {
  const { id, kind, text: before, active } = await add();
  const seen = { kind, text: before, active };
  await library.rule({ id, text: 'no sequels' });

  expect(refusedIn(await library.rule({ id, seen, text: 'no remakes' }))).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'taste_rule', record: { text: 'no sequels' } }],
  });
  const now = { kind, text: 'no sequels', active };
  expect(codesIn(await library.rule({ id, seen: now, text: 'no remakes' }))).toEqual(['saved']);
});

test('rules added at the same moment may pass the limit, and the profile still gives all', async () => {
  const oldest = await add();
  for (let place = 0; place < MAX_ACTIVE_RULES - 2; place += 1) {
    library.wait(1);
    await library.rule({ kind: 'prefer', text: `${place}` });
  }

  const together = Array.from({ length: 8 }, (_, place) =>
    library.rule({ kind: 'avoid', text: `at once ${place}` }),
  );
  expect((await Promise.all(together)).flatMap(codesIn)).toEqual(Array(8).fill('saved'));

  const { rules } = await library.profile();
  expect([rules.total, rules.items.length]).toEqual([57, 57]);
  expect(rules.items.map(({ id }) => id)).toContain(oldest.id);
  expect(codesIn(await library.rule({ kind: 'avoid', text: 'later' }))).toEqual(['too_many_rules']);
});
