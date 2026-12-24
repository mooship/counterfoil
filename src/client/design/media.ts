/** Custom properties do not work in media queries, so the one breakpoint lives here. */
export const media = {
  wide: '(min-width: 900px)',
  dark: '(prefers-color-scheme: dark)',
  reducedMotion: '(prefers-reduced-motion: reduce)',
} as const;
