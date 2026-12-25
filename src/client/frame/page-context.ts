import { createContext, type RefCallback, use } from 'react';

/** What the frame gives to a page that draws its own heading. */
export type PageFrame = {
  /** Goes on the one `h1` of the page, in whatever it shows, so that it can take focus. */
  headingProps: { id: string; tabIndex: -1; ref: RefCallback<HTMLElement> };
  /** Whether the page stands beside the tab that it belongs to, rather than in its place. */
  isBeside: boolean;
};

export const PageFrameContext = createContext<PageFrame | null>(null);

export function usePageFrame(): PageFrame {
  const frame = use(PageFrameContext);
  if (!frame) throw new Error('Only a page with its own heading is given one');
  return frame;
}

/** The path that the frame is drawing, which changes as one with the pages. */
export const ShownPathContext = createContext('/');
