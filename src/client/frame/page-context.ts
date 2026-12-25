import { createContext, type RefCallback, use } from 'react';
import type { Tab } from './tabs.ts';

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

/** The tab whose screen this is, which a title opened from it keeps beside it. */
export const ListTabContext = createContext<Tab['path']>('/');

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** The tab that the page was opened from. */
    from?: Tab['path'] | undefined;
  }
}

/** The path that the frame is drawing, which changes as one with the pages. */
export const ShownPathContext = createContext('/');
