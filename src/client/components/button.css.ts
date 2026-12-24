import { recipe } from '@vanilla-extract/recipes';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, radius, size, space } = tokens;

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
    touchAction: 'manipulation',
    transitionProperty: 'opacity',
    transitionDuration: motion.fast,
    selectors: {
      '&:active': { opacity: 0.8 },
    },
  },
  variants: {
    kind: {
      primary: {
        backgroundColor: color.accent,
        borderColor: color.accent,
        color: color.onAccent,
      },
      quiet: { backgroundColor: 'transparent', borderColor: color.line, color: color.ink },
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
  },
});
