import { useLayoutEffect, useRef, type ReactNode } from "react";
import { leaveFocus } from "../lib/parked";

/** A tab's place on the board: shown, or parked (lib/parked.ts), its state kept mounted either way. */
export function ParkedTab({ parked, children }: { parked: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (parked) leaveFocus(ref.current);
  }, [parked]);
  return (
    <div
      ref={ref}
      data-parked={parked || undefined}
      className={parked ? "tab-parked absolute inset-0 flex h-full min-h-0 flex-col" : "absolute inset-0 flex h-full min-h-0 flex-col"}
    >
      {children}
    </div>
  );
}
