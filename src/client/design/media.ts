/** Custom properties do not work in media queries, so the one breakpoint lives here. */
export const media = {
  wide: '(min-width: 900px)',
  // A container too narrow for its text, which rem measures as the reader has set it.
  cramped: '(max-width: 14rem)',
  dark: '(prefers-color-scheme: dark)',
  forcedColors: '(forced-colors: active)',
  reducedMotion: '(prefers-reduced-motion: reduce)',
} as const;
