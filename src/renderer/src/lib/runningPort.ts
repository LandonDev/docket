// What a layout may add to show what is running (docs/agents/what-is-running.md "The screens"): a Running section
// in a thread's right panel, and a computer's things in place of its Load list. Empty, both are as they always
// were: the panel lists Activity, and the Load section its costs, threads and batches. The layout binds its parts
// at load, so the old app never reads `running.get`.
import type { ComponentType, ReactNode } from "react";
import type { Session } from "./session";

export type RunningParts = {
  /** The panel's Running section for the thread a pane shows. It takes Activity's seat. */
  Section: ComponentType<{ session: Session }>;
  /** A computer's things, thread by thread, under its meters. `fallback` is the list the page held before: drawn
   *  for a computer that cannot answer (a Docket from before the read), so no computer loses what it showed. */
  Computer: ComponentType<{ environmentId: string; onOpenThread: (threadId: string) => void; fallback: ReactNode }>;
};

export const runningPort: { parts: RunningParts | null } = { parts: null };
