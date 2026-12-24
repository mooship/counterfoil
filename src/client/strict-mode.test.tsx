import { useEffect } from 'react';
import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';

function Probe({ effect }: { effect: () => void }) {
  useEffect(() => effect(), [effect]);
  return null;
}

test('component tests run in StrictMode, which runs each effect twice', async () => {
  const effect = vi.fn();

  await render(<Probe effect={effect} />);

  expect(effect).toHaveBeenCalledTimes(2);
});
