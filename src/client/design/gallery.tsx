import { useState } from 'react';
import type { StubColour } from '#domain/stub-colour.ts';
import { Button } from '../components/button.tsx';
import { CheckGroup } from '../components/check-group.tsx';
import { Chips } from '../components/chips.tsx';
import { Choice } from '../components/choice.tsx';
import { RatingInput } from '../components/rating-input.tsx';
import { Detail, Row, Rows } from '../components/rows.tsx';
import { Segmented } from '../components/segmented.tsx';
import { SelectField } from '../components/select-field.tsx';
import { Sheet } from '../components/sheet.tsx';
import { BlankStub, Stub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import { TextArea } from '../components/text-area.tsx';
import { TextField } from '../components/text-field.tsx';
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

/** Every component in every state, for development and visual tests only. */
export function Gallery() {
  const [torn, setTorn] = useState(false);
  const [rating, setRating] = useState<number | null>(8);
  const [unrated, setUnrated] = useState<number | null>(null);
  const [segment, setSegment] = useState('Automatic');
  const [zone, setZone] = useState('Europe/London');
  const [access, setAccess] = useState('read');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chosen, setChosen] = useState(['watched']);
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
        </div>
      </section>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Blank stub</h2>
        <BlankStub>
          <p>Nothing printed on it yet.</p>
        </BlankStub>
      </section>

      <section className={styles.narrow}>
        <h2 className={styles.heading}>Fields</h2>
        <TextField label="Title" name="title" />
        <TextField
          label="Where I watched"
          name="where"
          description="A service, a cinema or a sofa."
        />
        <TextField label="Year" name="year" value="19980" error="Enter a year with four digits." />
        <Segmented
          label="Theme"
          name="segments"
          options={['Automatic', 'Light', 'Dark'].map((value) => ({ value, label: value }))}
          value={segment}
          onValueChange={setSegment}
        />
        <SelectField
          label="Time zone"
          name="zone"
          value={zone}
          onValueChange={setZone}
          options={['Europe/London', 'Asia/Tokyo'].map((value) => ({ value, label: value }))}
        />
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
    </main>
  );
}
