import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import { letterOf, type StubOrder } from '#domain/stub-order.ts';
import { Button } from '../components/button.tsx';
import { SelectField } from '../components/select-field.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { formatDate, formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import type { Change, useSections } from './sections.ts';
import { StubList } from './stub-list.tsx';
import * as styles from './stubs.css.ts';

type Sections = ReturnType<typeof useSections>['sections'];

/** The small heading that a title stands under, in each order. */
const groupOf: Record<StubOrder, (item: ListedStub) => string> = {
  latest: ({ lastWatchedOn }) =>
    lastWatchedOn === null ? m.group_no_date() : formatDate(lastWatchedOn, 'year'),
  rating: ({ stub }) =>
    stub.rating === null ? m.no_rating() : m.chip_rating({ rating: formatNumber(stub.rating) }),
  name: ({ title }) => letterOf(title.name),
};

/** In the order that the server gave, which puts those of one heading together. */
function groupsOf(items: readonly ListedStub[], order: StubOrder) {
  const groups = new Map<string, ListedStub[]>();
  for (const item of items) {
    const heading = groupOf[order](item);
    const group = groups.get(heading);
    if (group) group.push(item);
    else groups.set(heading, [item]);
  }
  return [...groups];
}

/**
 * That another view is slow to come, or could not be had. Always there, so that what is put
 * into it is announced.
 */
export function ChangeNotice({
  isSlow,
  hasFailed,
  retry,
  control,
}: Change & {
  /** What was used to ask for it. */
  control: () => HTMLElement | null | undefined;
}) {
  return (
    <div className={isSlow || hasFailed ? styles.notice : visuallyHidden}>
      <p role="status" className={styles.quiet}>
        {isSlow && m.loading()}
        {hasFailed && m.list_change_failed()}
      </p>
      {hasFailed && <TryAgain onRetry={retry} control={control} />}
    </div>
  );
}

/**
 * It goes once it is pressed, and by itself when the network is back. The control that was
 * used then takes the focus it had, without moving the page.
 */
function TryAgain({
  onRetry,
  control,
}: {
  onRetry: () => void;
  control: () => HTMLElement | null | undefined;
}) {
  const place = useRef<HTMLDivElement>(null);
  const giveFocus = useEffectEvent((node: HTMLElement | null) => {
    if (node?.contains(document.activeElement)) control()?.focus({ preventScroll: true });
  });

  useLayoutEffect(() => {
    const node = place.current;
    return () => giveFocus(node);
  }, []);

  return (
    <div ref={place}>
      <Button kind="quiet" onClick={onRetry}>
        {m.try_again()}
      </Button>
    </div>
  );
}

export function StubSections({
  sections,
  layout,
  order,
  wantedOrder,
  onOrder,
  change,
}: {
  sections: Sections;
  layout: ListLayout;
  /** That of the list that is shown, which lags while another is asked for. */
  order: StubOrder;
  wantedOrder: StubOrder;
  onOrder: (order: StubOrder) => void;
  /** What has become of a change of order. */
  change: Change;
}) {
  const sorting = useRef<HTMLDivElement>(null);

  const { watching, upToDate, paused, watched } = sections;
  const inProgress = watching.length + upToDate.length + paused.length;
  const groups = groupsOf(watched, order);

  // What a heading says of all under it, a ticket does not repeat.
  const plain = (heading: string, items: readonly ListedStub[], before: number) =>
    items.length > 0 && (
      <section className={styles.section}>
        <h2 className={styles.heading}>{heading}</h2>
        <StubList items={items} layout={layout} headingLevel={3} hidesStatus before={before} />
      </section>
    );

  return (
    <>
      {plain(m.watching_heading(), watching, 0)}
      {plain(m.status_up_to_date(), upToDate, watching.length)}
      {plain(m.taking_a_break(), paused, watching.length + upToDate.length)}
      {sections.watched.length > 0 && (
        <section className={styles.section}>
          <div ref={sorting} className={styles.sorted}>
            <h2 className={styles.heading}>{m.status_watched()}</h2>
            <div>
              <SelectField
                label={m.order_label()}
                labelHidden
                name="order"
                options={[
                  { value: 'latest', label: m.order_latest() },
                  { value: 'rating', label: m.order_rating() },
                  { value: 'name', label: m.order_name() },
                ]}
                value={wantedOrder}
                onValueChange={(chosen) => onOrder(chosen as StubOrder)}
              />
            </div>
          </div>
          <ChangeNotice {...change} control={() => sorting.current?.querySelector('select')} />
          {groups.map(([heading, items], at) => (
            <section key={heading} className={styles.group}>
              <h3 className={styles.groupHeading}>{heading}</h3>
              <StubList
                items={items}
                layout={layout}
                headingLevel={4}
                hidesStatus
                before={inProgress + groups.slice(0, at).flatMap(([, above]) => above).length}
              />
            </section>
          ))}
        </section>
      )}
      {plain(m.gave_up(), sections.gaveUp, inProgress + watched.length)}
    </>
  );
}
