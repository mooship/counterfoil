import { expect, test } from 'vitest';
import type { ListedChange } from '../../server/settings.ts';
import { isUndo, partsOf, writesIn } from './describe-write.ts';

const at = '2026-12-20T18:30:00.000Z';
const stub = {
  status: 'watching',
  rating: null,
  reaction: null,
  reasons: [],
  whereWatched: null,
  tags: [],
  colour: null,
};
const viewing = {
  seasonNumber: null,
  watchedOn: '2026-12-20',
  datePrecision: 'day',
  completed: true,
  rating: null,
  reaction: null,
  reasons: [],
};
const rule = { kind: 'avoid', text: 'no heists', active: true };
const suggestion = { outcome: 'open', reason: 'Slow.' };
const title = { titleId: 'silt', name: 'Silt' };

type Entity = ListedChange['entity'];

const change = (entity: Entity, before: object | null, after: object | null, over: object = {}) =>
  ({
    id: 'change',
    writeId: 'write',
    operation: 'change',
    createdAt: at,
    undoneAt: null,
    entity,
    before,
    after,
    title: entity === 'taste_rule' ? null : title,
    ...over,
  }) as unknown as ListedChange;

/** In words, without the marks that keep a name apart. */
function told(...changes: ListedChange[]): string {
  const words = writesIn(changes.toReversed(), false).flatMap((write) =>
    partsOf(write).map(({ did }) => did.join(' ')),
  );
  return words.join('\n').replaceAll(/[\u2068\u2069]/g, '');
}

test.for<[Entity, object | null, object | null, string]>([
  ['title', null, title, 'Added to your library.'],
  ['title', title, null, 'Removed from your library.'],
  ['title', { name: 'Sild' }, title, 'Renamed. It was “Sild”.'],
  ['title', { name: 'Silt', year: 1 }, title, 'Its details changed.'],
  ['stub', stub, null, 'Its stub was removed.'],
  ['stub', stub, { ...stub, status: 'dropped' }, 'Marked as dropped.'],
  ['stub', stub, { ...stub, status: 'want' }, 'Put in Up next.'],
  ['stub', stub, { ...stub, rating: 8 }, 'Rated 8 out of 10.'],
  ['stub', { ...stub, rating: 8 }, stub, 'The rating of 8 was removed.'],
  ['stub', stub, { ...stub, reaction: 'Slow.' }, 'Your reaction was written down.'],
  [
    'stub',
    { ...stub, reaction: 'Slow.' },
    { ...stub, reaction: 'Fast.' },
    'Your reaction was changed.',
  ],
  ['stub', { ...stub, reaction: 'Slow.' }, stub, 'Your reaction was removed.'],
  ['stub', stub, { ...stub, whereWatched: 'A sofa' }, 'Where you watched it was changed.'],
  ['stub', stub, { ...stub, tags: ['calm'] }, 'Its tags were changed.'],
  ['stub', stub, { ...stub, reasons: ['funny'] }, 'Your reasons: Funny.'],
  ['stub', { ...stub, reasons: ['funny'] }, stub, 'Your reasons were removed: Funny.'],
  [
    'stub',
    { ...stub, reasons: ['funny'] },
    { ...stub, reasons: ['gripping', 'too_slow'] },
    'Your reasons: Gripping and Too slow.',
  ],
  [
    'viewing',
    null,
    { ...viewing, reasons: ['funny'] },
    'A viewing was logged. Watched on 20 December 2026. Your reasons: Funny.',
  ],
  ['stub', stub, { ...stub, colour: 3 }, 'The colour of its stub was changed.'],
  [
    'stub',
    { ...stub, status: 'want', watchlistPosition: 2 },
    { ...stub, status: 'want', watchlistPosition: 1 },
    'Its place on the watchlist was changed.',
  ],
  ['stub', stub, { ...stub }, 'Something small changed.'],
  // As read before an update of the app, with no reasons at all.
  [
    'stub',
    { ...stub, reasons: undefined },
    { ...stub, reasons: undefined },
    'Something small changed.',
  ],
  ['viewing', null, viewing, 'A viewing was logged. Watched on 20 December 2026.'],
  [
    'viewing',
    null,
    { ...viewing, seasonNumber: 2, datePrecision: 'month', completed: false },
    'A viewing of season 2 was logged. Watched in December 2026. Not finished.',
  ],
  [
    'viewing',
    null,
    { ...viewing, seasonNumber: 0, watchedOn: null, datePrecision: 'unknown' },
    'A viewing of the specials was logged.',
  ],
  ['viewing', viewing, null, 'A viewing was removed.'],
  ['viewing', viewing, { ...viewing, rating: 3 }, 'A viewing was changed.'],
  ['suggestion', null, suggestion, 'Suggested to you.'],
  ['suggestion', suggestion, null, 'The suggestion was removed.'],
  ['suggestion', suggestion, { outcome: 'dismissed' }, 'The suggestion was turned down.'],
  [
    'suggestion',
    suggestion,
    { ...suggestion, reason: 'x' },
    'What was said of a suggestion was changed.',
  ],
  ['taste_rule', null, { ...rule, kind: 'prefer' }, 'New: look for “no heists”'],
  ['taste_rule', rule, { ...rule, text: 'no sagas' }, 'Now: avoid “no sagas”'],
  ['taste_rule', { ...rule, active: false }, rule, 'Turned on: “no heists”'],
  ['taste_rule', rule, null, 'Removed: “no heists”'],
])('a change to a %s is told in words (%#)', ([entity, before, after, words]) => {
  expect(told(change(entity, before, after))).toBe(words);
});

test('what is the same for the viewing and the stub is said once', () => {
  expect(
    told(
      change('viewing', null, { ...viewing, rating: 9 }),
      change('stub', stub, { ...stub, status: 'watched', rating: 9 }),
    ),
  ).toBe(
    'A viewing was logged. Watched on 20 December 2026. Rated 9 out of 10. Marked as watched.',
  );
});

test('many viewings are counted, whether logged or removed', () => {
  const logged = change('viewing', null, viewing);
  const removed = change('viewing', viewing, null);

  expect(told(logged, logged, logged)).toBe('3 viewings were logged.');
  expect(told(removed, removed)).toBe('2 viewings were removed.');
});

test('an undo is told apart, and says what it put back', () => {
  const undo = change(
    'stub',
    { ...stub, rating: 2 },
    { ...stub, rating: 9 },
    { operation: 'undo_change' },
  );

  expect(told(undo)).toBe('Rating changed from 2 to 9.');
  expect(writesIn([undo], false).map(isUndo)).toEqual([true]);
  expect(writesIn([change('stub', stub, null)], false).map(isUndo)).toEqual([false]);
});

test('a write to several titles is told for each', () => {
  const lamp = { title: { titleId: 'lamp', name: 'Lamp' } };
  const [write] = writesIn(
    [
      change('stub', stub, { ...stub, rating: 3 }, lamp),
      change('stub', stub, { ...stub, status: 'watched', rating: 8 }),
    ],
    false,
  );

  expect(write && partsOf(write)).toEqual([
    { id: 'silt', name: 'Silt', isTitle: true, did: ['Marked as watched.', 'Rated 8 out of 10.'] },
    { id: 'lamp', name: 'Lamp', isTitle: true, did: ['Rated 3 out of 10.'] },
  ]);
});

test('writes are put together even if they were made at the same time', () => {
  const one = change('title', null, title, { writeId: 'one' });
  const other = change('taste_rule', null, rule, { writeId: 'other' });

  expect(
    told(one, other, change('stub', null, { ...stub, rating: 7 }, { writeId: 'one' })).split('\n'),
  ).toEqual([
    'Added to your library. Marked as watching. Rated 7 out of 10.',
    'New: avoid “no heists”',
  ]);
});

test('changes that belong to no write stand alone', () => {
  const alone = (id: string) => change('stub', stub, null, { id, writeId: null });

  expect(writesIn([alone('a'), alone('b')], false).map(({ changeId }) => changeId)).toEqual([
    'a',
    'b',
  ]);
});

test('a record that was found without being asked is said to have been added', () => {
  const found = change('title', title, title, { operation: 'find_record' });

  expect(told(found)).toBe('Details from Wikidata were added.');
});

test('a write is named after its title, or after what it is', () => {
  const [first] = writesIn([change('stub', stub, null)], false);
  const [second] = writesIn([change('taste_rule', null, rule)], false);
  const [third] = writesIn([change('stub', stub, null, { title: null })], false);

  expect([first, second, third].map((write) => write && partsOf(write)[0]?.name)).toEqual([
    'Silt',
    'Taste rule',
    'A title that has gone',
  ]);
});

test.for<[object[] | undefined, object[], string]>([
  [[], [{ season: 2, date: '2027-04-02' }], 'Your date for season 2 was set to 2 April 2027.'],
  // As a change from before there were any such dates has it.
  [
    undefined,
    [{ season: 2, date: '2027-04-02' }],
    'Your date for season 2 was set to 2 April 2027.',
  ],
  [[{ season: 2, date: '2027-04-02' }], [], 'Your date for season 2 was cleared.'],
  [
    [{ season: 2, date: '2027-04-02' }],
    [{ season: 2, date: '2027-05-03' }],
    'Your date for season 2 was set to 3 May 2027.',
  ],
])('a date of the owner for a season is said, from %j to %j', ([before, after, said]) => {
  const was = { ...stub, localSeasonDates: before };
  expect(told(change('stub', was, { ...stub, localSeasonDates: after }))).toBe(said);
});

test.for([
  ['manual', 'wikidata', 'Details from Wikidata were added.'],
  ['manual', 'tvmaze', 'Details from a catalogue were added.'],
  ['manual', 'wikidata+tvmaze', 'Details from a catalogue were added.'],
  ['tvmaze', 'wikidata+tvmaze', 'Details from Wikidata were added.'],
  ['wikidata', 'manual', 'Details from the catalogue were removed.'],
  ['wikidata+tvmaze', 'tvmaze', 'Details from the catalogue were removed.'],
  ['tvmaze', 'tvmaze', 'Its details changed.'],
] as const)('a title that went from %s to %s says "%s"', ([was, is, words]) => {
  const one = change('title', { ...title, source: was }, { ...title, source: is });

  expect(told(one)).toBe(words);
});
