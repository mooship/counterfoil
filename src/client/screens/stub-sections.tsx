import { letterOf, type StubOrder } from '#domain/stub-order.ts';
import { SelectField } from '../components/select-field.tsx';
import { formatDate, formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';
import type { ListLayout } from './list-layout.ts';
import type { useSections } from './sections.ts';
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

export function StubSections({
  sections,
  layout,
  order,
  wantedOrder,
  onOrder,
}: {
  sections: Sections;
  layout: ListLayout;
  /** That of the list that is shown, which lags while another is asked for. */
  order: StubOrder;
  wantedOrder: StubOrder;
  onOrder: (order: StubOrder) => void;
}) {
  // What a heading says of all under it, a ticket does not repeat.
  const plain = (heading: string, items: readonly ListedStub[]) =>
    items.length > 0 && (
      <section className={styles.section}>
        <h2 className={styles.heading}>{heading}</h2>
        <StubList items={items} layout={layout} headingLevel={3} hidesStatus />
      </section>
    );

  return (
    <>
      {plain(m.watching_heading(), sections.watching)}
      {plain(m.status_up_to_date(), sections.upToDate)}
      {plain(m.taking_a_break(), sections.paused)}
      {sections.watched.length > 0 && (
        <section className={styles.section}>
          <div className={styles.sorted}>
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
          {groupsOf(sections.watched, order).map(([heading, items]) => (
            <section key={heading} className={styles.group}>
              <h3 className={styles.groupHeading}>{heading}</h3>
              <StubList items={items} layout={layout} headingLevel={4} hidesStatus />
            </section>
          ))}
        </section>
      )}
      {plain(m.gave_up(), sections.gaveUp)}
    </>
  );
}
