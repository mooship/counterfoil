import { expect, onTestFinished, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { LoadMore } from './load-more.tsx';

type Over = {
  rows?: readonly string[];
  hasMore?: boolean;
  isComing?: boolean;
  onLoad?: () => void;
};

function List({ rows = ['One'], hasMore = true, isComing = false, onLoad = () => {} }: Over) {
  return (
    <div>
      <ul>
        {rows.map((row) => (
          <li key={row}>
            <article>
              <a href={`#${row}`}>{row}</a>
            </article>
          </li>
        ))}
      </ul>
      <LoadMore
        hasMore={hasMore}
        isLoading={isComing}
        hasFailed={false}
        isComing={isComing}
        onLoad={onLoad}
      />
      <button type="button">Elsewhere</button>
    </div>
  );
}

test('what says that more is coming is in the page, empty, before it is written into', async () => {
  /** What was put into something that was in the page already. */
  const filled: Node[] = [];
  const watcher = new MutationObserver((changes) => {
    for (const { target, addedNodes } of changes) if (addedNodes.length > 0) filled.push(target);
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  onTestFinished(() => watcher.disconnect());

  const screen = await render(<List isComing />);

  const status = screen.getByRole('status');
  await expect.element(status).toHaveTextContent('Loading.');
  expect(filled).toContain(status.element());
});

test('it is one element from first to last, after the button', async () => {
  const screen = await render(<List />);
  const status = screen.getByRole('status').element();
  const button = screen.getByRole('button', { name: 'Load more titles' }).element();

  await screen.rerender(<List isComing />);

  await expect.poll(() => status.textContent).toBe('Loading.');
  expect(button.compareDocumentPosition(status)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  await screen.rerender(<List hasMore={false} />);

  expect(screen.getByRole('status').element()).toBe(status);
});

test('focus that has moved on stays where it is when the answer comes', async () => {
  const screen = await render(<List />);
  const button = screen.getByRole('button', { name: 'Load more titles' });
  (button.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await screen.rerender(<List isComing />);
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
  (elsewhere.element() as HTMLElement).focus();

  await screen.rerender(<List rows={['One', 'Two']} />);

  await expect.element(screen.getByRole('link', { name: 'Two' })).toBeVisible();
  await expect.element(elsewhere).toHaveFocus();
});

test('more that comes by itself is said where it can be seen, with no button there', async () => {
  const screen = await render(<List hasMore={false} isComing />);

  const status = screen.getByRole('status');
  await expect.element(status).toHaveTextContent('Loading.');
  // Asked of the page, as what is clipped by what is around it still has a size of its own.
  const { left, top, height } = status.element().getBoundingClientRect();
  expect(document.elementFromPoint(left + 2, top + height / 2)).toBe(status.element());
});
