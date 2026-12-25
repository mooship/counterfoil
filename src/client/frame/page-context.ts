import { createContext, type RefCallback, use } from 'react';
import type { About } from '../offline/change.ts';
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

export type Saved = {
  /** What was done, already translated, such as "Viewing logged.". */
  message: string;
  /**
   * The writes that Undo takes back, newest first. One that is still to be sent is named by its
   * change. With none, there is no Undo.
   */
  writeIds: readonly string[];
  /** The title that it is about, to name an undo by that has to wait. */
  about?: About | undefined;
  /** Told once all of them have been taken back. */
  onUndone?: () => void;
};

export const SavedContext = createContext<(saved: Saved) => void>(() => {});

/** Says at the foot of the screen what a change from the app did, with a way to take it back. */
export const useSaved = () => use(SavedContext);

/** How long that is said for: long enough to be read, and to get to with a thumb. */
export const SHOWN_FOR = 15_000;
