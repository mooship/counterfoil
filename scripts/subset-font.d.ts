/** What scripts/make-fonts.ts uses of the package, which has no types of its own. */
declare module 'subset-font' {
  function subsetFont(
    font: Buffer,
    letters: string,
    options: {
      targetFormat: 'woff2';
      /** One value, or a range that stays variable, for each axis. */
      variationAxes: Record<string, number | { min: number; max: number; default: number }>;
    },
  ): Promise<Buffer>;

  export = subsetFont;
}
