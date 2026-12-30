import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const field = style({ display: 'grid', gap: space.xxs });

export const label = style({ fontWeight: font.weightStrong });

const controlRule = {
  width: '100%',
  minHeight: size.target,
  paddingBlock: space.xs,
  paddingInline: space.sm,
  // Never smaller than the base size, or iOS zooms the page.
  fontSize: text.md,
  color: color.ink,
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  selectors: {
    '&[aria-invalid]': { borderColor: color.danger },
    // The browser's own is too faint in the dark.
    '&::placeholder': { color: color.muted, opacity: 1 },
    // An iPhone puts a date in the middle.
    '&::-webkit-date-and-time-value': { textAlign: 'start' },
    // WebKit does not call a date `:focus-visible` while the focus is on a part of it.
    '&[type="date"]:focus': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: `calc(-1 * ${size.border})`,
    },
  },
  '@supports': {
    // Only WebKit, which on a computer fills an empty date field faintly with today, so that it
    // looks chosen. Others show what to type there. A half-typed date is invalid, and stays.
    '(-webkit-hyphens: none)': {
      selectors: {
        '&[data-empty]:not(:focus-within):not(:invalid)::-webkit-datetime-edit': { opacity: 0 },
      },
    },
  },
} as const;

export const control = style(controlRule);

/** Where a drawing lies over a field. */
export const frame = style({ position: 'relative', display: 'grid' });

const drawing = {
  position: 'absolute',
  top: '50%',
  translate: '0 -50%',
  width: size.mark,
  height: size.mark,
  fill: 'none',
  stroke: 'currentColor',
  pointerEvents: 'none',
} as const;

export const magnifier = style({ ...drawing, insetInlineStart: space.sm, color: color.muted });

export const search = style([
  control,
  {
    paddingInlineStart: `calc(${space.sm} + ${size.mark} + ${space.xs})`,
    textOverflow: 'ellipsis',
  },
]);

export const arrow = style({ ...drawing, insetInlineEnd: space.sm });

/** With an arrow of our own, as the device's sits on the border. */
export const select = style([
  control,
  {
    appearance: 'none',
    paddingInlineEnd: `calc(${space.sm} + ${size.mark} + ${space.xs})`,
    textOverflow: 'ellipsis',
  },
]);

export const description = style({ fontSize: text.sm, color: color.muted });

export const error = style({
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  color: color.danger,
});
