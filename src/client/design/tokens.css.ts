import { createThemeContract } from '@vanilla-extract/css';

/**
 * What a theme must fill in. Names describe a role, so that a completely
 * different theme could use them without any becoming a lie.
 */
export const tokens = createThemeContract({
  color: {
    bg: null,
    surface: null,
    ink: null,
    muted: null,
    line: null,
    divider: null,
    accent: null,
    onAccent: null,
    danger: null,
    onDanger: null,
    scrim: null,
    category1: null,
    category2: null,
    category3: null,
    category4: null,
    category5: null,
    category6: null,
    onCategory: null,
  },
  font: {
    family: null,
    weightBody: null,
    weightStrong: null,
    weightDisplay: null,
    stretchBody: null,
    stretchDisplay: null,
    leadingBody: null,
    leadingDisplay: null,
  },
  text: { xs: null, sm: null, md: null, lg: null, xl: null, xxl: null, xxxl: null },
  space: {
    xxs: null,
    xs: null,
    sm: null,
    md: null,
    lg: null,
    xl: null,
    xxl: null,
    xxxl: null,
  },
  size: {
    target: null,
    mark: null,
    border: null,
    stroke: null,
    focus: null,
    measure: null,
    measureNarrow: null,
    masthead: null,
    headline: null,
    column: null,
    content: null,
    side: null,
    word: null,
    screen: null,
    raisedHeight: null,
    results: null,
  },
  radius: { control: null },
  shadow: { raised: null },
  motion: { fast: null, slow: null, patience: null, ease: null },
});

export type Theme = {
  readonly [Group in keyof typeof tokens]: {
    readonly [Name in keyof (typeof tokens)[Group]]: string;
  };
};
