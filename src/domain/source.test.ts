import { expect, test } from 'vitest';
import { licenceAddress } from './source.ts';

test('the licence of a copy on GitHub is read beside its code', () => {
  expect(licenceAddress('https://github.com/someone/fork')).toBe(
    'https://github.com/someone/fork/blob/main/LICENSE',
  );
  expect(licenceAddress('https://github.com/someone/fork/')).toBe(
    'https://github.com/someone/fork/blob/main/LICENSE',
  );
  // As GitHub gives it for cloning.
  expect(licenceAddress('https://github.com/someone/fork.git')).toBe(
    'https://github.com/someone/fork/blob/main/LICENSE',
  );
});

// Where the file is cannot be told from such an address, and a broken link would say nothing.
test.for([
  'https://code.stubs.example/someone/fork',
  'https://github.com/someone/fork/tree/other',
  'https://github.com/someone',
])('the licence of a copy at %s is read where it is published', (source) => {
  expect(licenceAddress(source)).toBe('https://www.gnu.org/licenses/agpl-3.0.html');
});
