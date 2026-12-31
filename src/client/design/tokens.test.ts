import { expect, test } from 'vitest';
import { light } from './themes/light.ts';

/** What SPEC.md 8.5 keeps out of the names of tokens: hues, brands, components and tickets. */
const RULED_OUT = {
  hue: 'amber black blue brown cream cyan gold gray green grey indigo orange pink purple red teal violet white yellow',
  brand: 'anthropic archivo claude cloudflare counterfoil',
  component:
    'button chip choice dialog field input menu pill rail row search segmented select sheet tab toast',
  ticket: 'perforation poster stock stub tear ticket',
};

test.for(Object.entries(RULED_OUT))('no token is named after a %s', ([, words]) => {
  const ruledOut = new Set(words.split(' '));
  const named = Object.values(light)
    .flatMap((group) => Object.keys(group))
    .filter((name) => name.split(/(?=[A-Z0-9])/).some((word) => ruledOut.has(word.toLowerCase())));

  expect(named).toEqual([]);
});
