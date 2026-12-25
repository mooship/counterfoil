import { m } from '../paraglide/messages.js';
import { EmptyState } from '../states/states.tsx';

export function AddScreen() {
  return (
    <EmptyState title={m.add_title()}>
      <p>{m.add_empty()}</p>
    </EmptyState>
  );
}
