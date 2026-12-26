import type {} from '@vitest/browser-playwright';
import { afterEach } from 'vitest';
import { configure } from 'vitest-browser-react/pure';
import { forgetDevice } from './offline/queue.ts';

configure({ reactStrictMode: true });

// Runs after the clean-up of the test itself. No test starts with what another left waiting.
afterEach(() => forgetDevice());
