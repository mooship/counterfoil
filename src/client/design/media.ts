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
  dark: '(prefers-color-scheme: dark)',
  forcedColors: '(forced-colors: active)',
  reducedMotion: '(prefers-reduced-motion: reduce)',
} as const;
