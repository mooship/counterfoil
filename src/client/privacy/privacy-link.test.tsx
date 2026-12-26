import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { SignInPage } from '../sign-in/sign-in-page.tsx';

test('the sign-in page links to the privacy page', async () => {
  const screen = await render(<SignInPage onSignedIn={async () => {}} />);

  await expect
    .element(screen.getByRole('link', { name: 'Privacy' }))
    .toHaveAttribute('href', '/privacy');
});

test('not once a session has ended, as leaving would lose what was typed', async () => {
  const screen = await render(<SignInPage hasEnded onSignedIn={async () => {}} />);

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.getByRole('link').elements()).toEqual([]);
});
