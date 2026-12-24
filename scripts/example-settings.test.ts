import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, test } from 'vitest';
import { readConfiguration } from '#infrastructure/configuration.ts';

test('the example settings are complete, except for a token that anyone could read', () => {
  const example = parseEnv(readFileSync('.dev.vars.example', 'utf8'));

  expect(readConfiguration(example)).toEqual({ ok: false, invalidNames: ['SETUP_TOKEN'] });
});
