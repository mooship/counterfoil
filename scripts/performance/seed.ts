/* An invented library of the size that SPEC.md 12 names, written by the app's own use cases. */
import { acceptedIn, owner } from '#application/in-memory/use-cases.ts';
import type { createInstance } from '../../e2e/test-setup.ts';

type Library = Awaited<ReturnType<typeof createInstance>>['library'];

const FIRST = ['Paper', 'Amber', 'Quiet', 'Northern', 'Hollow', 'Silver', 'Crooked', 'Distant'];
const SECOND = ['Lantern', 'Harbour', 'Orchard', 'Signal', 'Ledger', 'Meadow', 'Compass', 'Tide'];
const GENRES = ['Drama', 'Comedy', 'Mystery', 'Documentary', 'Animation', 'Thriller'];

const pick = <Item>(items: readonly Item[], at: number) => items[at % items.length] as Item;

const day = (at: number) =>
  new Date(Date.UTC(2026, 10, 30) - (at % 1800) * 86_400_000).toISOString().slice(0, 10);

/** A third of what is in progress is on a break. */
function statusAt(at: number) {
  if (at % 25 === 0) return 'dropped';
  if (at % 16 === 4) return at % 3 === 0 ? 'paused' : 'watching';
  return 'watched';
}

/**
 * A quarter are series, of which a quarter are in progress, more than two pages of the list, as of
 * someone who begins more than they finish. Most of the rest are watched, and some are dropped or
 * only wanted.
 */
export async function seed(library: Library, size: number): Promise<string> {
  let viewings: object[] = [];
  let firstId = '';
  const log = async () => {
    if (viewings.length === 0) return;
    const reply = await library.log(viewings, owner);
    if (!reply.ok || reply.items.some((item) => !item.ok)) {
      throw new Error(`A viewing was refused: ${JSON.stringify(reply).slice(0, 500)}`);
    }
    viewings = [];
  };
  for (let at = 0; at < size; at += 1) {
    const kind = at % 4 === 0 ? 'series' : 'film';
    const added = await library.add(
      {
        kind,
        name: `${pick(FIRST, at)} ${pick(SECOND, Math.floor(at / 8))} ${at + 1}`,
        year: 1960 + (at % 66),
        genres: [pick(GENRES, at), pick(GENRES, at + 2)],
        originalLanguage: at % 5 === 0 ? 'fr' : 'en',
        isDifferent: true,
      },
      owner,
    );
    const { title } = acceptedIn(added);
    if (!title) throw new Error('There is no title');
    firstId ||= title.id;
    // One in ten is only wanted.
    if (at % 10 === 9) continue;
    viewings.push({
      titleId: title.id,
      seasonNumber: kind === 'series' ? 1 : null,
      watchedOn: day(at),
      datePrecision: 'day',
      rating: 1 + (at % 10),
      reaction: at % 3 === 0 ? 'Slow to start, and worth staying for.' : null,
      resultingStatus: statusAt(at),
    });
    if (viewings.length === 25) await log();
  }
  await log();
  return firstId;
}
