import { Fragment } from 'react';

/**
 * Words with an address or a time zone among them, which in large text break after one of its
 * separators, and not inside a part of it.
 */
export function Breakable({ children }: { children: string }) {
  return (
    // One box, or a button would set each piece beside the next.
    <span>
      {children.split(/(?<=[/_.:])/).map((part, place, parts) => (
        // By all that is read up to here, as a part can come twice.
        <Fragment key={parts.slice(0, place + 1).join('')}>
          {place > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
