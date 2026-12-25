import { Link } from '@tanstack/react-router';
import { use, useState, ViewTransition } from 'react';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Stub } from '../components/stub.tsx';
import { StubRow } from '../components/stub-row.tsx';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { ListTabContext, ShownPathContext } from '../frame/page-context.ts';
import { useIsPending } from '../offline/pending.ts';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import * as styles from './listed-ticket.css.ts';
import { detailsOf, ratingOf, statuses } from './stub-face.ts';

/**
 * A stub can leave the list while it has focus, as when its title closes and what was loaded
 * since no longer fits. Focus then goes to the heading, and not to the top of the document.
 */
function keepFocus(stub: HTMLElement | null) {
  if (!stub) return;
  const page = stub.closest('[data-page]');
  return () => {
    if (!page || !stub.contains(document.activeElement)) return;
    // Only hidden, or moved to another page, it is still in the document after the change.
    queueMicrotask(() => {
      if (!stub.isConnected && document.activeElement === document.body) focusPageHeading(page);
    });
  };
}

/** Where a title's page is, and how a link to it from a list is made. */
export function useTitleLink(titleId: string) {
  // Widened, because the router's types know only the addresses that are written out.
  const to: string = `/titles/${titleId}`;
  const shown = use(ShownPathContext);
  const from = use(ListTabContext);
  // With a title open beside the list, the next takes its place, so that one Close or Back
  // returns to the list.
  return { to, state: { from }, replace: shown.startsWith('/titles/'), isOpen: shown === to };
}

/** A stub in a list, whole or seen edge on, which opens the title's page. */
export function ListedTicket({
  title,
  stub,
  layout,
  headingLevel,
  hidesStatus = false,
}: ListedStub & { layout: ListLayout; headingLevel: 2 | 3; hidesStatus?: boolean }) {
  const { isOpen, ...linkTo } = useTitleLink(title.id);
  // Only a stub that is being opened or closed is named. With all of them named, every change
  // of the list would start a view transition, which holds up typing and moves focus back.
  const [isCarried, setIsCarried] = useState(isOpen);
  if (isOpen && !isCarried) setIsCarried(true);
  const status = statuses[stub.status]();
  const isPending = useIsPending(title.id);
  const printed = {
    name: title.name,
    details: detailsOf(title),
    // What waits is marked also where all have one status, which the list then leaves out.
    ...((!hidesStatus || isPending) && {
      status: isPending ? m.status_unsent({ status }) : status,
    }),
    rating: stub.rating === null ? undefined : ratingOf(stub.rating),
    colour: stub.colour ?? stubColourFor(title.id),
    headingLevel,
    link: (cover: { className: string; 'aria-labelledby': string }) => (
      <Link {...linkTo} onClick={() => setIsCarried(true)} {...cover} />
    ),
  };

  return (
    // The name passes to the page that opens. A new key, because React only carries an
    // element over from a boundary that goes to one that comes.
    <ViewTransition
      key={isOpen ? 'open' : 'shut'}
      {...(isCarried && !isOpen && { name: `stub-${title.id}` })}
      share="ticket"
      default="none"
    >
      <div ref={keepFocus} className={styles.listed}>
        {layout === 'grid' ? (
          <Stub {...printed} torn={stub.status === 'watched'} />
        ) : (
          <StubRow {...printed} />
        )}
      </div>
    </ViewTransition>
  );
}
