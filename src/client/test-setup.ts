import type {} from '@vitest/browser-playwright';
import { beforeEach } from 'vitest';
import { configure } from 'vitest-browser-react/pure';
import './design/fonts/archivo.css';
import { light } from './design/themes/light.ts';
import { forgetSignIn } from './server/device.ts';

configure({ reactStrictMode: true });

// Fetched before any test, so that nothing is measured in the fallback and then moves.
const { family, weightBody, weightDisplay } = light.font;
const faces = await Promise.all([
  document.fonts.load(`${weightBody} ${light.text.md} ${family}`),
  document.fonts.load(`${weightDisplay} extra-condensed ${light.text.md} ${family}`),
]);
// Loading a family that nothing declares succeeds, with nothing in it.
if (faces.some((found) => found.length === 0)) throw new Error('Archivo is not declared');

// The mark of a sign-in would otherwise open the next test, or file, as a returning device.
beforeEach(forgetSignIn);
