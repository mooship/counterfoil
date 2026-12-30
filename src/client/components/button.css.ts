import { recipe } from '@vanilla-extract/recipes';
import { hover } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const button = recipe({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: size.target,
    minWidth: size.target,
    paddingInline: space.md,
    borderRadius: radius.control,
    borderWidth: size.border,
    borderStyle: 'solid',
    fontWeight: font.weightStrong,
    // A link may look like a button too.
    textDecoration: 'none',
    cursor: 'pointer',
  },
  variants: {
    kind: {
      primary: {
        backgroundColor: color.accent,
        borderColor: color.accent,
        color: color.onAccent,
      },
      quiet: {
        // As a field is, beside which it often stands.
        backgroundColor: color.surface,
        borderColor: color.line,
        color: color.ink,
        '@media': { [hover]: { selectors: { '&:hover': { borderColor: color.ink } } } },
      },
      // Words alone, for what is offered on each of many rows.
      plain: {
        backgroundColor: 'transparent',
        borderColor: 'transparent',
        color: color.muted,
        fontSize: text.sm,
        // It has no box, so its words are what lines up with what is around it.
        paddingInline: 0,
        textDecoration: 'underline',
        '@media': { [hover]: { selectors: { '&:hover': { color: color.ink } } } },
      },
      danger: {
        backgroundColor: color.danger,
        borderColor: color.danger,
        color: color.onDanger,
      },
    },
    pending: {
      true: {
        cursor: 'progress',
        backgroundColor: color.surface,
        borderColor: color.line,
        color: color.muted,
      },
    },
    isUnavailable: {
      true: {
        cursor: 'default',
        backgroundColor: color.surface,
        // Dashed, so that it is told apart from one that can be pressed without its colour.
        borderStyle: 'dashed',
        borderColor: color.line,
        color: color.muted,
        '@media': { [hover]: { selectors: { '&:hover': { borderColor: color.line } } } },
      },
    },
  },
});
