import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

const onADay = { watchedOn: '2026-12-23', datePrecision: 'day' };

test('the example of the specification is logged in one request', async () => {
  const { id: titleId } = await library.addTitle({ kind: 'series' });

  const logged = await library.log([
    {
      titleId,
      seasonNumber: 1,
      completed: true,
      watchedOn: '2026-12-23',
      datePrecision: 'day',
      rating: 8,
      reaction: 'Loved the set design.',
      resultingStatus: 'watching',
    },
  ]);

  const { viewing, stub, outcome } = acceptedIn(logged);
  expect(outcome).toBe('saved');
  expect(viewing).toMatchObject({
    seasonNumber: 1,
    completed: true,
    ...onADay,
    rating: 8,
    reaction: 'Loved the set design.',
    stubId: stub?.id,
  });
  // The rating of a season is not one of the series.
  expect(stub).toMatchObject({ titleId, status: 'watching', rating: null, version: 1 });
  expect(await library.entry(titleId)).toMatchObject({ stub, viewings: [viewing] });
});

test('every change says who made it, through what, and what was there before and after', async () => {
  const { id: titleId } = await library.addTitle();
  const first = acceptedIn(await library.log([{ titleId, ...onADay }]));
  const second = acceptedIn(await library.log([{ titleId, isRewatch: true }], owner));

  const [viewing, stub, ...earlier] = await library.changes();
  const details = {
    actor: 'owner',
    clientName: null,
    operation: 'log_viewings',
    writeId: second.writeId,
  };
  expect(stub).toMatchObject({ ...details, before: first.stub, after: second.stub });
  expect(viewing).toMatchObject({ ...details, before: null, after: second.viewing });
  expect(earlier).toHaveLength(3);
  for (const change of earlier) {
    expect(change).toMatchObject({ actor: 'assistant', clientName: 'Example', before: null });
  }
});

test("a film's first viewing fills an empty overall rating, and a rewatch changes nothing", async () => {
  const { id: titleId } = await library.addTitle();

  const logged = await library.log([
    { titleId, watchedOn: '2020-01-01', datePrecision: 'day', rating: 8 },
    { titleId, ...onADay, rating: 5 },
  ]);

  expect(codesIn(logged)).toEqual(['saved', 'saved']);
  expect(acceptedIn(logged).stub).toMatchObject({ rating: 8, status: 'watched', version: 1 });
  expect((await library.entry(titleId))?.viewings.map(({ rating }) => rating)).toEqual([8, 5]);
});

test('two seasons of a series are written together, and each has its own reply', async () => {
  const [series, film] = [await library.addTitle({ kind: 'series' }), await library.addTitle()];

  const logged = await library.log([
    { titleId: series.id, seasonNumber: 1 },
    { titleId: film.id },
    { titleId: series.id, seasonNumber: 2, resultingStatus: 'watched' },
  ]);

  const [first, other, second] = [0, 1, 2].map((place) => acceptedIn(logged, place));
  expect([first?.viewing?.seasonNumber, second?.viewing?.seasonNumber]).toEqual([1, 2]);
  expect(second?.stub).toMatchObject({ status: 'watched', version: 1 });
  expect(first?.stub).toEqual(second?.stub);
  expect(first?.writeId).toBe(second?.writeId);
  expect(other?.writeId).not.toBe(first?.writeId);
});

test('an item that is wrong is refused, and the others are written', async () => {
  const [series, film] = [await library.addTitle({ kind: 'series' }), await library.addTitle()];

  const logged = await library.log([
    { titleId: library.newId() },
    { titleId: series.id },
    { titleId: film.id, seasonNumber: 1 },
    { titleId: film.id, watchedOn: '2026-12-25', datePrecision: 'day' },
    { titleId: film.id, watchedOn: '2027-01-01', datePrecision: 'year' },
    { titleId: film.id, ...onADay },
  ]);

  expect(codesIn(logged)).toEqual([
    'title_not_found',
    'season_needed',
    'season_not_allowed',
    'date_in_future',
    'date_in_future',
    'saved',
  ]);
  expect((await library.entry(series.id))?.stub).toBeNull();
  expect((await library.entry(film.id))?.viewings).toHaveLength(1);
});

test('a date is stored only as far as it is known', async () => {
  const { id: titleId } = await library.addTitle();

  // Some time this month is not in the future, whichever day of it was sent.
  const logged = await library.log([
    { titleId, watchedOn: '2026-12-31', datePrecision: 'month' },
    { titleId },
  ]);

  expect(acceptedIn(logged).viewing).toMatchObject({ watchedOn: '2026-12-01' });
  expect(acceptedIn(logged, 1).viewing).toMatchObject({
    watchedOn: null,
    datePrecision: 'unknown',
  });
});

test('a repeat gives the viewing that is there, says so and writes nothing', async () => {
  const { id: titleId } = await library.addTitle();
  const first = acceptedIn(await library.log([{ titleId, ...onADay, rating: 8 }]));
  const before = await library.changes();

  const again = acceptedIn(
    await library.log([{ titleId, ...onADay, rating: 2, resultingStatus: 'dropped' }]),
  );

  expect(again).toMatchObject({
    outcome: 'already_logged',
    writeId: null,
    notSaved: ['rating', 'resultingStatus'],
  });
  expect([again.viewing, again.stub]).toEqual([first.viewing, first.stub]);
  expect(await library.changes()).toEqual(before);
});

test('a repeat fills an empty rating and reaction, says so, and one undo takes both back', async () => {
  const { id: titleId } = await library.addTitle();
  const first = acceptedIn(await library.log([{ titleId, ...onADay }]));
  await library.update([{ titleId, status: 'paused' }]);
  const before = await library.entry(titleId);
  library.wait(1);

  const again = acceptedIn(
    await library.log([{ titleId, ...onADay, rating: 7, reaction: 'Slow', completed: false }]),
  );

  expect(again).toMatchObject({
    outcome: 'saved',
    filled: ['rating', 'reaction'],
    notSaved: ['completed'],
    formerStatus: null,
  });
  const filled = { rating: 7, reaction: 'Slow', updatedAt: library.ports.now() };
  expect(again.viewing).toEqual({ ...first.viewing, ...filled });
  // The rating of a film's only viewing, by the same rule as when it is logged with one.
  expect(again.stub).toMatchObject({ rating: 7, status: 'paused' });

  await library.undoWrite(again.writeId);
  const after = await library.entry(titleId);
  expect(after?.viewings).toEqual(before?.viewings);
  expect(after?.stub).toMatchObject({ rating: null, status: 'paused' });
});

test('a repeat fills only what is empty, and names what it did not replace', async () => {
  const { id: titleId } = await library.addTitle({ kind: 'series' });
  const season = { titleId, seasonNumber: 2, ...onADay };
  await library.log([{ ...season, rating: 8 }]);

  const again = acceptedIn(await library.log([{ ...season, rating: 3, reaction: 'Bleak' }]));

  expect(again).toMatchObject({ outcome: 'saved', filled: ['reaction'], notSaved: ['rating'] });
  expect(again.viewing).toMatchObject({ rating: 8, reaction: 'Bleak' });
  expect(again.stub).toMatchObject({ rating: null, status: 'watching' });

  const same = acceptedIn(await library.log([{ ...season, rating: 8, reaction: 'Bleak' }]));
  expect(same).toMatchObject({ outcome: 'already_logged', filled: [], notSaved: [] });
});

test('a repeat fills a viewing that is not finished, and leaves it so', async () => {
  const { id: titleId } = await library.addTitle();
  await library.log([{ titleId, ...onADay, completed: false }]);

  const again = acceptedIn(await library.log([{ titleId, ...onADay, reaction: 'Slow' }]));

  expect(again).toMatchObject({ outcome: 'saved', filled: ['reaction'] });
  expect(again.viewing).toMatchObject({ completed: false, reaction: 'Slow' });
  expect(again.stub?.status).toBe('watching');
});

test('a repeat within one batch gives the viewing that the first made', async () => {
  const { id: titleId } = await library.addTitle();

  const logged = await library.log([{ titleId }, { titleId }, { titleId, isRewatch: true }]);

  expect(codesIn(logged)).toEqual(['saved', 'already_logged', 'saved']);
  expect(acceptedIn(logged, 1).viewing).toEqual(acceptedIn(logged, 0).viewing);
  expect((await library.entry(titleId))?.viewings).toHaveLength(2);
});

test('a viewing with no date is a repeat for ten minutes', async () => {
  const { id: titleId } = await library.addTitle();
  await library.log([{ titleId }]);

  library.wait(10);
  expect(codesIn(await library.log([{ titleId }]))).toEqual(['already_logged']);
  library.wait(1);
  expect(codesIn(await library.log([{ titleId }]))).toEqual(['saved']);
});

test('a write that loses a race is refused with the records as they are now', async () => {
  const { id: titleId } = await library.addTitle();
  await library.update([{ titleId, status: 'want' }]);
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await library.update([{ titleId, reaction: 'Written first' }]);
    return save(...writes);
  };

  const refused = refusedIn(await library.log([{ titleId }]));

  const entry = await library.entry(titleId);
  expect(refused.code).toBe('conflict');
  // Not the title, which the caller named and which may be long.
  expect(refused.current).toEqual([{ entity: 'stub', record: entry?.stub }]);
  expect(entry).toMatchObject({ stub: { reaction: 'Written first' }, viewings: [] });
});

test('a viewing that is finished later that day is finished, not repeated', async () => {
  const { id: titleId } = await library.addTitle();
  const begun = acceptedIn(await library.log([{ titleId, ...onADay, completed: false }]));
  expect(begun.stub?.status).toBe('watching');
  library.wait(1);

  const finished = acceptedIn(
    await library.log([{ titleId, ...onADay, completed: true, rating: 8, reaction: 'Slow' }]),
  );

  expect(finished).toMatchObject({ outcome: 'saved', notSaved: [] });
  expect(finished.viewing).toEqual({
    ...begun.viewing,
    completed: true,
    rating: 8,
    reaction: 'Slow',
    updatedAt: library.ports.now(),
  });
  // It is still the first viewing of the film.
  expect(finished.stub).toMatchObject({ status: 'watched', rating: 8, version: 2 });
  expect((await library.entry(titleId))?.viewings).toEqual([finished.viewing]);

  const [change] = await library.changes();
  await library.undo(change?.id ?? '');
  expect((await library.entry(titleId))?.viewings).toEqual([begun.viewing]);
});

test('finishing a viewing fills what is empty, and says what it did not replace', async () => {
  const { id: titleId } = await library.addTitle();
  await library.log([{ titleId, ...onADay, completed: false, reaction: 'So far, so good' }]);

  const finished = acceptedIn(
    await library.log([
      { titleId, ...onADay, completed: true, rating: 3, reaction: 'It fell apart' },
    ]),
  );

  expect(finished).toMatchObject({ outcome: 'saved', notSaved: ['reaction'] });
  expect(finished.viewing).toMatchObject({ rating: 3, reaction: 'So far, so good' });
});

test('a viewing is finished within one batch too', async () => {
  const { id: titleId } = await library.addTitle();

  const logged = await library.log([
    { titleId, ...onADay, completed: false },
    { titleId, ...onADay, completed: true, rating: 8 },
    { titleId, ...onADay, rating: 5, completed: false },
  ]);

  expect(codesIn(logged)).toEqual(['saved', 'saved', 'already_logged']);
  const viewing = { completed: true, rating: 8 };
  for (const place of [0, 1, 2]) expect(acceptedIn(logged, place).viewing).toMatchObject(viewing);
  expect(acceptedIn(logged, 2).notSaved).toEqual(['completed', 'rating']);
  expect((await library.entry(titleId))?.viewings).toMatchObject([viewing]);
});

test('every item shows the stub as it is after the request', async () => {
  const { id: titleId } = await library.addTitle({ kind: 'series' });
  await library.log([{ titleId, seasonNumber: 1, ...onADay }]);

  const logged = await library.log([
    { titleId, seasonNumber: 2, ...onADay, resultingStatus: 'watched' },
    { titleId, seasonNumber: 1, ...onADay },
  ]);

  expect(codesIn(logged)).toEqual(['saved', 'already_logged']);
  const stub = (await library.entry(titleId))?.stub;
  expect(stub).toMatchObject({ status: 'watched', version: 2 });
  expect([acceptedIn(logged).stub, acceptedIn(logged, 1).stub]).toEqual([stub, stub]);
});

test('a status that was given beats one worked out, whatever the order', async () => {
  const { id: titleId } = await library.addTitle({ kind: 'series' });

  const logged = await library.log([
    { titleId, seasonNumber: 3, resultingStatus: 'watched' },
    { titleId, seasonNumber: 2 },
    { titleId, seasonNumber: 1 },
  ]);

  expect(acceptedIn(logged).stub?.status).toBe('watched');
});

test('the second viewing in a batch does not speak for a new film', async () => {
  const { id: titleId } = await library.addTitle();

  const logged = await library.log([{ titleId }, { titleId, ...onADay, rating: 8 }]);

  expect(codesIn(logged)).toEqual(['saved', 'saved']);
  expect(acceptedIn(logged).stub?.rating).toBeNull();
});

test.for([
  // The clock says 10:00 UTC on 24 December.
  ['Pacific/Kiritimati', '2026-12-25', '2026-12-26'],
  ['UTC', '2026-12-24', '2026-12-25'],
  ['Pacific/Pago_Pago', '2026-12-23', '2026-12-24'],
] as const)(
  'in %s, %s can have been watched and %s cannot',
  async ([timeZone, today, tomorrow]) => {
    await library.ports.preferences.save({ timeZone }, new Date(0));
    const { id: titleId } = await library.addTitle();
    library.wait(timeZone === 'Pacific/Pago_Pago' ? 0 : 30);

    const logged = await library.log(
      [today, tomorrow].map((watchedOn) => ({ titleId, watchedOn, datePrecision: 'day' })),
    );

    expect(codesIn(logged)).toEqual(['saved', 'date_in_future']);
  },
);

test('finishing a viewing does not bring back a rating that was cleared', async () => {
  const { id: titleId } = await library.addTitle();
  const begun = { titleId, ...onADay, completed: false, rating: 5, resultingStatus: 'dropped' };
  await library.log([begun]);
  await library.update([{ titleId, rating: null }], owner);

  const plain = acceptedIn(await library.log([{ titleId, ...onADay }]));
  expect(plain).toMatchObject({ outcome: 'already_logged', notSaved: [] });
  expect(plain.stub).toMatchObject({ rating: null, status: 'dropped' });
  expect(plain.viewing?.completed).toBe(false);

  const finished = acceptedIn(await library.log([{ titleId, ...onADay, completed: true }]));
  expect(finished).toMatchObject({ outcome: 'saved', notSaved: [] });
  expect(finished.stub).toMatchObject({ rating: null, status: 'watched' });
});

test('a rating that finishing did not use says nothing of the film', async () => {
  const { id: titleId } = await library.addTitle();
  await library.log([{ titleId, ...onADay, completed: false, rating: 5 }]);
  await library.update([{ titleId, rating: null }], owner);

  const finished = acceptedIn(
    await library.log([{ titleId, ...onADay, completed: true, rating: 8 }]),
  );

  expect(finished).toMatchObject({ notSaved: ['rating'], viewing: { rating: 5 } });
  expect(finished.stub?.rating).toBeNull();
});

test('what was not saved is worked out once the whole batch is done', async () => {
  const { id: titleId } = await library.addTitle({ kind: 'series' });
  await library.log([{ titleId, seasonNumber: 1, ...onADay, resultingStatus: 'watching' }]);

  const logged = await library.log([
    { titleId, seasonNumber: 1, ...onADay, resultingStatus: 'watched' },
    { titleId, seasonNumber: 2, ...onADay, resultingStatus: 'watched' },
    { titleId, seasonNumber: 1, ...onADay, resultingStatus: 'paused' },
  ]);
  expect([0, 1, 2].map((place) => acceptedIn(logged, place).notSaved)).toEqual([
    [],
    [],
    ['resultingStatus'],
  ]);

  const changed = await library.log([
    { titleId, seasonNumber: 3, ...onADay, resultingStatus: 'dropped' },
    { titleId, seasonNumber: 4, ...onADay, resultingStatus: 'watched' },
  ]);
  expect(acceptedIn(changed).notSaved).toEqual(['resultingStatus']);
});
