import type {} from '@vitest/browser-playwright';
import { beforeEach } from 'vitest';
import { configure } from 'vitest-browser-react/pure';
import { forgetSignIn } from './server/device.ts';

configure({ reactStrictMode: true });

// The mark of a sign-in would otherwise open the next test, or file, as a returning device.
beforeEach(forgetSignIn);
