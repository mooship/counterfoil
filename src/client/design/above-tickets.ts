/**
 * For what lies over the page, such as the bar of tabs. A ticket that moves to its page is
 * painted over everything that is not a group of the view transition too, and this makes it one.
 * It neither fades nor moves, and shows as it was, or as it is if it was not there before
 * (frame.css.ts).
 */
export const aboveTickets = (name: string) =>
  ({ viewTransitionName: name, viewTransitionClass: 'still' }) as const;
