import { useCallback, useLayoutEffect, useRef } from "react";

/** A memoized row must use the latest navigation and list order on press. */
export function useRowAction<Args extends unknown[]>(action: (...args: Args) => void) {
  const latest = useRef(action);
  useLayoutEffect(() => { latest.current = action; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
