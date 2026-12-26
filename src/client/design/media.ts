/** Custom properties do not work in media queries, so the one breakpoint lives here. */
export const media = {
  wide: '(min-width: 900px)',
  // A container too narrow for its text, which rem measures as the reader has set it.
  cramped: '(max-width: 14rem)',
  // A container with room for a row of words in columns, which the window says nothing of
  // while a title is open beside the list.
  columns: '(min-width: 30rem)',
  // Room for two panes of words, which larger text needs more of. In `em`, a query follows
  // the text size that is set in the browser.
  panes: '(min-width: 56.25em)',
  // A container with room for ten targets side by side.
  ten: '(min-width: 32rem)',
  // A window with too little height for anything to stay put in it.
  short: '(max-height: 25rem)',
  dark: '(prefers-color-scheme: dark)',
  forcedColors: '(forced-colors: active)',
  reducedMotion: '(prefers-reduced-motion: reduce)',
} as const;

/**
 * A pointer that can rest on something, which a finger cannot. By itself, because all of
 * `media` goes to the browser, and only styles ask for this.
 */
export const hover = '(hover: hover)';
