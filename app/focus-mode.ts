"use client";

import { createContext, useContext, useLayoutEffect } from "react";

/**
 * Lets a screen ask the tab bar to step aside while a timed round is running,
 * so a stray click can't switch tabs mid-round. The default is a no-op, so a
 * screen rendered outside the tab bar still works.
 */
export const FocusModeContext = createContext<(source: string, active: boolean) => void>(
  () => {},
);

/** While `active` is true, the tab bar is hidden. `source` names the caller. */
export function useFocusMode(source: string, active: boolean): void {
  const setFocusMode = useContext(FocusModeContext);

  useLayoutEffect(() => {
    setFocusMode(source, active);
    return () => setFocusMode(source, false);
  }, [active, setFocusMode, source]);
}
