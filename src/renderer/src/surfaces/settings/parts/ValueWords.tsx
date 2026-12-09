import type { ReactNode } from "react";
import { cn } from "../../../lib/cn";

/**
 * A setting's value as words, in a control's place, for a key that may read the set but not change it: the row
 * still says what applies, in the muted ink a computer's page gives a value it may not change (`ThreadsRows`), and
 * the page's one `ManagedLine` says who can. Every value said as words is this one 12px form; a number adds
 * `tabular-nums`.
 */
export function ValueWords({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span data-value-words="" className={cn("text-xs text-muted-foreground", className)}>
      {children}
    </span>
  );
}
