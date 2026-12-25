import { Link } from '@tanstack/react-router';
import { use, ViewTransition } from 'react';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Stub } from '../components/stub.tsx';
import { ListTabContext, ShownPathContext } from '../frame/page-context.ts';
import type { ListedStub } from '../server/queries.ts';
import * as styles from './listed-ticket.css.ts';
import { detailsOf, ratingOf, statuses } from './stub-face.ts';

/** A stub in a list, which opens the title's page. */
export function ListedTicket({ title, stub }: ListedStub) {
  // Widened, because the router's types know only the addresses that are written out.
  const address: string = `/titles/${title.id}`;
  const shown = use(ShownPathContext);
  const isOpen = shown === address;
  const from = use(ListTabContext);
  // With a title open beside the list, the next takes its place, so that one Close or Back
  // returns to the list.
  const replace = shown.startsWith('/titles/');

  return (
    // The name passes to the page that opens. A new key, because React only carries an
    // element over from a boundary that goes to one that comes.
    <ViewTransition
      key={isOpen ? 'open' : 'shut'}
      {...(!isOpen && { name: `stub-${title.id}` })}
      share="ticket"
      default="none"
    >
      <div className={styles.listed}>
        <Stub
          name={title.name}
          details={detailsOf(title)}
          status={statuses[stub.status]()}
          rating={stub.rating === null ? undefined : ratingOf(stub.rating)}
          colour={stub.colour ?? stubColourFor(title.id)}
          torn={stub.status === 'watched'}
          headingLevel={2}
          link={(cover) => <Link to={address} state={{ from }} replace={replace} {...cover} />}
        />
      </div>
    </ViewTransition>
  );
}
