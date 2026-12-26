import { useRef } from 'react';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import '../frame/pointer.ts';
import { ShowMore } from './show-more.tsx';

function Rows({ rows, pages }: { rows: readonly string[]; pages: number }) {
  const place = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={place}>
        {rows.map((row) => (
          <h3 key={row} tabIndex={-1}>
            {row}
          </h3>
        ))}
      </div>
      <ShowMore
        place={place}
        label="More"
        loadingLabel="Loading."
        list={{
          data: { pages: Array.from({ length: pages }) },
          hasNextPage: true,
          isFetchingNextPage: false,
          isFetchNextPageError: false,
          error: null,
          fetchNextPage: () => {},
        }}
      />
    </>
  );
}

test('focus goes to the first row that a page adds', async () => {
  const screen = await render(<Rows rows={['One']} pages={1} />);
  await screen.getByRole('button', { name: 'More' }).click();

  await screen.rerender(<Rows rows={['One', 'Two']} pages={2} />);

  await expect.element(screen.getByRole('heading', { name: 'Two' })).toHaveFocus();
});

// Safari gives a pressed button no focus, and would ring what is focused next.
test('the row that a press brings is not ringed', async () => {
  const screen = await render(<Rows rows={['One']} pages={1} />);
  const more = screen.getByRole('button', { name: 'More' });
  more.element().addEventListener('mousedown', (event) => event.preventDefault());
  await more.click();

  await screen.rerender(<Rows rows={['One', 'Two']} pages={2} />);

  const row = screen.getByRole('heading', { name: 'Two' });
  await expect.element(row).toHaveFocus();
  expect(getComputedStyle(row.element()).outlineStyle).toBe('none');
});

test('after a page that adds no row, focus stays where it is when rows come later', async () => {
  const screen = await render(<Rows rows={['One']} pages={1} />);
  const more = screen.getByRole('button', { name: 'More' });
  await more.click();
  await screen.rerender(<Rows rows={['One']} pages={2} />);
  await userEvent.tab({ shift: true });

  await screen.rerender(<Rows rows={['One', 'Two']} pages={2} />);

  await expect.element(screen.getByRole('heading', { name: 'Two' })).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Two' })).not.toHaveFocus();
});
