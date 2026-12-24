import { useRouter, useRouterState } from '@tanstack/react-router';

/**
 * Whether a sheet is open, kept in the history, so that Back closes it instead of leaving
 * the page. Spread the result on a `Sheet`.
 */
export function useSheet(name: string) {
  const router = useRouter();
  const open = useRouterState({ select: ({ location }) => location.state.sheet === name });

  function onOpenChange(isOpen: boolean) {
    // Asked of the history itself, which a second press cannot find out of date.
    if (isOpen === (router.history.location.state.sheet === name)) return;
    if (isOpen) {
      router.navigate({
        to: '.',
        search: true,
        state: (state) => ({ ...state, sheet: name }),
        resetScroll: false,
      });
    } else {
      router.history.back();
    }
  }

  return { open, onOpenChange };
}
