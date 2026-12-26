import { globalStyle } from '@vanilla-extract/css';
import { masthead, sectionHeading } from '../design/headings.ts';
import { tokens } from '../design/tokens.css.ts';

/*
 * The look of /privacy, which the Worker writes as plain HTML. It cannot know the names
 * that a build gives to classes, so the styles go by the one attribute on the page.
 */
const { color, size, space } = tokens;
const page = '[data-privacy]';

globalStyle(page, {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
  maxWidth: size.sheet,
  marginInline: 'auto',
  padding: space.lg,
  paddingTop: `max(${space.xxl}, env(safe-area-inset-top))`,
  paddingBottom: `max(${space.xxl}, env(safe-area-inset-bottom))`,
  overflowWrap: 'anywhere',
});

globalStyle(`${page} h1`, masthead);

globalStyle(`${page} h2`, sectionHeading);

globalStyle(`${page} section`, {
  display: 'grid',
  gap: space.sm,
  // Parted as the parts of a title's page are.
  borderTop: `${size.stroke} dashed ${color.line}`,
  paddingTop: space.lg,
  marginTop: space.xs,
});

globalStyle(`${page} a`, {
  display: 'inline-block',
  paddingBlock: space.sm,
  color: color.accent,
});
