import { m } from '../paraglide/messages.js';
import { EmptyState } from '../states/states.tsx';

export function UpNextScreen() {
  return (
    <EmptyState title={m.up_next_title()}>
      <p>{m.up_next_empty()}</p>
    </EmptyState>
  );
}
