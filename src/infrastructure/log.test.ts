import { expect, test, vi } from 'vitest';
import { takeOverConsole } from './log.ts';

function fakeConsole() {
  const written = vi.fn();
  return {
    written,
    target: Object.fromEntries(
      Object.keys(console).map((name) => [name, written]),
    ) as unknown as Console,
  };
}

test('writes what the app logs as it is', () => {
  const { target, written } = fakeConsole();

  takeOverConsole(target)({ route: '/mcp' });

  expect(written.mock.calls).toEqual([[{ route: '/mcp' }]]);
});

test.for(['debug', 'dir', 'error', 'info', 'log', 'table', 'trace', 'warn'] as const)(
  'whatever else writes with console.%s says only that it did',
  (name) => {
    const { target, written } = fakeConsole();
    takeOverConsole(target);

    target[name]('https://evil.example/private', new Error('an invented secret'));

    expect(written.mock.calls).toEqual([[{ unexpectedLog: name }]]);
  },
);
