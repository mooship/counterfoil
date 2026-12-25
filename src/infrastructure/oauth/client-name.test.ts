import { expect, test } from 'vitest';
import { clientNameFrom } from './client-name.ts';

test.for([
  ['Claude”, 10:00. Checked by “Counterfoil', "Claude', 10:00. Checked by 'Counterfoil"],
  ['"a" „b‟ «c» ＂d＂', "'a' 'b' 'c' 'd'"],
  ['「a」 『b』 〝c〞', "'a' 'b' 'c'"],
  // Not called quotation marks, though they look like them.
  ['❝a❞ 🙶b🙷 ″c‶ ʺdˮ ״e〃', "'a' 'b' 'c' 'd' 'e'"],
  // Two single ones look like a double one, even once what was between them has gone.
  ["a'' b’\u200B’ c‘‘ d``", "a' b' c' d'"],
] as const)('%s cannot close the quotation marks around it', ([name, shown]) => {
  expect(clientNameFrom(name)).toBe(shown);
});

test.for(['Tim’s app', "Tim's app", 'Claude'])('%s stays as it is', (name) => {
  expect(clientNameFrom(name)).toBe(name);
});
