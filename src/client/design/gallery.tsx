import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { Breakable } from '../components/breakable.tsx';
import { Button } from '../components/button.tsx';
import { CheckGroup } from '../components/check-group.tsx';
import { Chips } from '../components/chips.tsx';
import { Choice } from '../components/choice.tsx';
import { Pills } from '../components/pills.tsx';
import { RatingInput } from '../components/rating-input.tsx';
import { Detail, Row, RowLinkWords, Rows, rowLink } from '../components/rows.tsx';
import { Segmented } from '../components/segmented.tsx';
import { SelectField } from '../components/select-field.tsx';
import { Sheet } from '../components/sheet.tsx';
import { ShowMore } from '../components/show-more.tsx';
import { BlankStub, Stub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import { TextArea } from '../components/text-area.tsx';
import { TextField } from '../components/text-field.tsx';
import { SavedMessage } from '../frame/saved.tsx';
import { useSheet } from '../frame/use-sheet.ts';
import { ActionLabel } from '../screens/settings/action-label.tsx';
import { ConfirmSheet } from '../screens/settings/confirm-sheet.tsx';
import { FailureNotice } from '../screens/settings/failure-notice.tsx';
import {
  EmptyState,
  OfflineNotice,
  Problem,
  StaleNotice,
  useIsOnline,
  Waiting,
} from '../states/states.tsx';
import * as styles from './gallery.css.ts';

const colours = [1, 2, 3, 4, 5, 6] as const satisfies StubColour[];

// Invented titles. No real catalogue data belongs in the repository.
const samples = [
  { name: 'Silt', details: 'Series, 2023', status: 'Watching', rating: 8, torn: false },
  {
    name: 'Nobody Took the Harbour',
    details: 'Film, 1998',
    status: 'Watched',
    rating: 10,
    torn: true,
  },
  { name: 'The Lamp Room', details: 'Film, 2011', status: 'Up next', torn: false },
  {
    name: 'Counterclock',
    details: 'Series, 2019 to 2024',
    status: 'Dropped',
    rating: 4,
    torn: true,
  },
  {
    name: 'The Extremely Long and Winding Account of a Lighthouse Keeper',
    details: 'Film, 1974',
    status: 'Paused',
    torn: false,
  },
  { name: 'Vuurtoring', details: 'Series, 2026', status: 'Watched', rating: 7, torn: true },
];

const themes = ['System', 'Light', 'Dark', 'Plain'];

function chooseTheme(theme: string) {
  if (theme === 'System') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme.toLowerCase());
}

const rowNames = ['First row', 'Second row', 'Third row'];
const nothingToFetch = () => {};

/** A list that is at its first row, with the rest to be asked for, and one that failed. */
function MoreRows() {
  const [count, setCount] = useState(1);
  const place = useRef<HTMLDivElement>(null);
  const list = {
    data: { pages: rowNames.slice(0, count) },
    hasNextPage: count < rowNames.length,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    error: null,
    fetchNextPage: () => setCount(count + 1),
  };
  const words = { label: 'Show earlier rows', loadingLabel: 'Loading.' };

  return (
    <>
      <div ref={place}>
        <Rows>
          {rowNames.slice(0, count).map((name) => (
            <Row key={name} name={name} headingLevel={3}>
              <Detail>Invented.</Detail>
            </Row>
          ))}
        </Rows>
      </div>
      <ShowMore list={list} place={place} {...words} />
      <p>While the next page is on its way:</p>
      <ShowMore
        list={{ ...list, isFetchingNextPage: true, hasNextPage: true }}
        place={place}
        {...words}
        label="Show more on the way"
      />
      <p>Once it has failed:</p>
      <ShowMore
        list={{
          ...list,
          hasNextPage: true,
          isFetchNextPageError: true,
          error: new Error('The next page did not load.'),
          fetchNextPage: nothingToFetch,
        }}
        place={place}
        {...words}
        label="Ask for it again"
      />
    </>
  );
}

/** What is said without a connection. The button makes the app believe that there is none. */
function Offline() {
  const isOnline = useIsOnline();
  // The rest of the app is not to be left believing it.
  useEffect(() => () => onlineManager.setOnline(true), []);

  return (
    <>
      <div className={styles.row}>
        <Button kind="quiet" onClick={() => onlineManager.setOnline(!isOnline)}>
          {isOnline ? 'Go offline' : 'Go online'}
        </Button>
      </div>
      <OfflineNotice />
      <Waiting />
    </>
  );
}

/** The message after a save, which goes by itself, so it is asked for. */
function SavedStrip() {
  const [client] = useState(() => new QueryClient());
  const [number, setNumber] = useState(0);
  const [isSaid, setIsSaid] = useState(false);
  function say() {
    setNumber(number + 1);
    setIsSaid(true);
  }

  return (
    <QueryClientProvider client={client}>
      <div className={styles.row}>
        <Button kind="quiet" onClick={say}>
          Show saved message
        </Button>
      </div>
      <SavedMessage
        saved={isSaid ? { number, message: 'Viewing logged.', writeIds: ['invented'] } : null}
        onDone={() => setIsSaid(false)}
      />
    </QueryClientProvider>
  );
}

function AskFirst() {
  const sheet = useSheet('invented-removal');

  return (
    <>
      <div className={styles.row}>
        <Button kind="quiet" onClick={() => sheet.onOpenChange(true)}>
          <ActionLabel short="Remove" full="Remove the laptop" />
        </Button>
      </div>
      <ConfirmSheet
        name="invented-removal"
        title="Remove the laptop?"
        action="Remove"
        pending="Removing."
        onConfirm={async () => {}}
      >
        <p>It will have to sign in again.</p>
      </ConfirmSheet>
      <FailureNotice>The file could not be made.</FailureNotice>
    </>
  );
}

/** Its sheet is kept in the history, so it is given one of its own, away from the address bar. */
function Asking() {
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute({ component: AskFirst }),
      history: createMemoryHistory(),
    }),
  );
  return <RouterProvider router={router} />;
}

/** A part of the gallery, named by its heading. */
function Part({
  name,
  narrow = false,
  children,
}: {
  name: string;
  narrow?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={narrow ? styles.narrow : styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.heading}>
        {name}
      </h2>
      {children}
    </section>
  );
}

/** One of several states that look much alike, under its name. */
function Variant({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={styles.variant}>
      <h3 className={styles.variantName}>{name}</h3>
      {children}
    </div>
  );
}

/** Every component in every state, for development and visual tests only. */
export function Gallery() {
  const [torn, setTorn] = useState(false);
  const [rating, setRating] = useState<number | null>(8);
  const [unrated, setUnrated] = useState<number | null>(null);
  const [access, setAccess] = useState('read');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chosen, setChosen] = useState(['watched']);
  const [tapped, setTapped] = useState<string[]>(['funny']);
  const [layout, setLayout] = useState('list');
  const [genre, setGenre] = useState('');
  const [reaction, setReaction] = useState('');
  const [chips, setChips] = useState(['Watched', 'Genre: Drama', 'Rated 7 or more']);

  return (
    <main className={styles.page}>
      <h1 className={styles.heading}>Design</h1>

      <section className={styles.section}>
        <h2 className={styles.heading}>Theme</h2>
        <div className={styles.row}>
          {themes.map((theme) => (
            <Button key={theme} kind="quiet" onClick={() => chooseTheme(theme)}>
              {theme}
            </Button>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Stubs</h2>
        <div className={styles.stubs}>
          {samples.map(({ rating: value, ...sample }, index) => (
            <Stub
              key={sample.name}
              {...sample}
              colour={colours[index % colours.length] ?? 1}
              rating={
                value ? { value, outOf: '/10', label: `Rated ${value} out of 10` } : undefined
              }
              headingLevel={3}
            />
          ))}
        </div>
      </section>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Prominent stub, and the tear</h2>
        <Stub
          name="The Lamp Room"
          details="Film, 2011"
          status={torn ? 'Watched' : 'Up next'}
          colour={4}
          torn={torn}
          headingLevel={3}
          prominent
        />
        {/* As in the library, where all of it opens the title. */}
        <Stub
          name="The Far Shore"
          details="Film, 2004"
          status="Watched"
          colour={5}
          torn
          headingLevel={3}
          link={(cover) => <a href="#far-shore" {...cover} />}
        />
        <div className={styles.row}>
          <Button onClick={() => setTorn(!torn)}>{torn ? 'Mend' : 'Mark as watched'}</Button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Buttons</h2>
        <div className={styles.row}>
          <Button>Log viewing</Button>
          <Button kind="quiet">Add to Up next</Button>
          <Button kind="danger">Delete everything</Button>
          <Button pending>Saving</Button>
          <Button kind="quiet" isUnavailable>
            Move up
          </Button>
        </div>
      </section>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Blank stub</h2>
        <BlankStub>
          <p>Nothing printed on it yet.</p>
        </BlankStub>
      </section>

      <Part name="Ticket that stands alone" narrow>
        <BlankStub below={<Button>Go on</Button>}>
          <p>Torn across, with what to do on the part that tears off.</p>
        </BlankStub>
      </Part>

      <Part name="Loading">
        <Variant name="A line">
          <Waiting />
        </Variant>
        <Variant name="A page">
          <Waiting drawn="page" />
        </Variant>
        <Variant name="The library">
          <Waiting drawn="library" />
        </Variant>
        <Variant name="A part of a page">
          <Waiting drawn="part" />
        </Variant>
        <Variant name="A ticket of known words">
          <Waiting drawn="ticket" room="Where the words of a ticket will be." />
        </Variant>
        <Variant name="A list">
          <Waiting drawn="list" />
        </Variant>
      </Part>

      <Part name="Empty">
        <EmptyState title="Nothing here yet">
          <p>What will be here is said on a blank ticket.</p>
        </EmptyState>
      </Part>

      <Part name="Failed" narrow>
        <Problem message="The page did not load." action="Try again" onAction={nothingToFetch} />
        <StaleNotice isStale onRetry={nothingToFetch} />
      </Part>

      <Part name="Offline" narrow>
        <Offline />
      </Part>

      <Part name="Saved" narrow>
        <SavedStrip />
      </Part>

      <Part name="Words that break" narrow>
        <p>
          <Breakable>
            https://stubs.example/a/very/long/address.that/breaks_after/its.separators
          </Breakable>
        </p>
      </Part>

      <Part name="Show more" narrow>
        <MoreRows />
      </Part>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Fields</h2>
        <TextField label="Title" name="title" />
        <TextField
          label="Where I watched"
          name="where"
          description="A service, a cinema or a sofa."
        />
        <TextField label="Year" name="year" value="19980" error="Enter a year with four digits." />
        <RatingInput label="Rating" name="rating" value={rating} onValueChange={setRating} />
        <RatingInput
          label="Not rated yet"
          name="unrated"
          value={unrated}
          onValueChange={setUnrated}
        />
        <Choice
          label="What it may do"
          name="access"
          value={access}
          onValueChange={setAccess}
          options={[
            {
              value: 'write',
              label: 'Read and change',
              description: 'Everything in your library.',
            },
            { value: 'read', label: 'Read only' },
          ]}
        />
        <Choice
          label="Nothing chosen yet"
          name="missing-access"
          value={null}
          onValueChange={() => {}}
          options={[
            { value: 'write', label: 'Read and change' },
            { value: 'read', label: 'Read only' },
          ]}
          error="Choose what the app may do."
        />
      </section>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Rows</h2>
        <Rows>
          <Row name="Silt" isTitle headingLevel={3} action={<Button kind="quiet">Undo</Button>}>
            <p>Marked as paused.</p>
            <Detail>You, 23:42</Detail>
          </Row>
          <Row name="Laptop" headingLevel={3}>
            <Detail>Not used yet.</Detail>
          </Row>
          <li>
            <a href="#connections" className={rowLink}>
              <RowLinkWords name="Connections" detail="What may read your library." />
            </a>
          </li>
        </Rows>
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Finding</h2>
        <TextField
          label="Search your library"
          name="search"
          type="search"
          labelHidden
          placeholder="Titles, reactions, tags"
        />
        <Segmented
          label="Layout"
          labelHidden
          name="layout"
          options={[
            { value: 'grid', label: 'Stubs' },
            { value: 'list', label: 'List' },
          ]}
          value={layout}
          onValueChange={setLayout}
        />
        <CheckGroup
          label="Status"
          options={[
            { value: 'want', label: 'Up next' },
            { value: 'watching', label: 'Watching' },
            { value: 'watched', label: 'Watched' },
          ]}
          value={chosen}
          onValueChange={setChosen}
        />
        <Pills
          label="What was good"
          options={[
            { value: 'funny', label: 'Funny' },
            { value: 'gripping', label: 'Gripping' },
            { value: 'long', label: 'lighthouse'.repeat(8) },
          ]}
          value={tapped}
          onValueChange={setTapped}
        />
        <TextArea
          label="What you thought"
          name="reaction"
          value={reaction}
          onValueChange={setReaction}
        />
        <TextArea
          label="Something long"
          name="long"
          value={`A long unbroken word: ${'lighthouse'.repeat(12)}`}
          onValueChange={() => {}}
        />
        <TextField label="Date watched" name="watched" type="date" value="2026-03-01" />
        <SelectField
          label="Genre"
          name="genre"
          options={[
            { value: '', label: 'Any genre' },
            { value: 'Drama', label: 'Drama' },
          ]}
          value={genre}
          onValueChange={setGenre}
        />
        <Chips
          label="Active filters"
          chips={chips.map((label) => ({
            key: label,
            label,
            onRemove: () => setChips((now) => now.filter((each) => each !== label)),
          }))}
          removeLabel="Remove filter:"
          clearLabel="Clear all"
          onClear={() => setChips([])}
          onEmptied={() => {}}
        />
        {samples.map(({ rating: value, torn: _, ...sample }, index) => (
          <StubRow
            key={sample.name}
            {...sample}
            colour={colours[index % colours.length] ?? 1}
            rating={value ? { value, outOf: '/10', label: `Rated ${value} out of 10` } : undefined}
            headingLevel={3}
          />
        ))}
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Sheet</h2>
        <div className={styles.row}>
          <Button onClick={() => setSheetOpen(true)}>Open sheet</Button>
        </div>
        <Sheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Log a viewing"
          closeLabel="Close"
        >
          <RatingInput
            label="Rating"
            name="sheet-rating"
            value={rating}
            onValueChange={setRating}
          />
          <TextField label="Reaction" name="reaction" description="Why it worked, or did not." />
          <Button>Log viewing</Button>
        </Sheet>
      </section>

      {/* Last, so that adding it moved no picture. */}
      <Part name="Asking first" narrow>
        <Asking />
      </Part>
    </main>
  );
}
