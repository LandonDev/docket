import { useMemo, useState } from "react";
import type { SectorKey } from "@shared/work";
import { useLifeosQuery, type LifeosQuery, type LifeosSession } from "../shell/lifeos";
import type { AgendaClient, AgendaEvent, Task, TasksClient } from "./client";

/**
 * Tasks' and Agenda's rows through the window's kept answers (docs/agents/work-lifeos.md "Rows kept"): the shared
 * clients read `tasks:list`, `projects:list` and `events:range` with `useLifeosQuery` in place of Convex's own
 * `useQuery`, so a visit paints the rows this window last read at once, its region `aria-busy` until the live answer
 * lands, and a row that answer no longer names leaves then. The writes stay the client's, on the same Convex client:
 * an optimistic change reaches these reads as it reached `useQuery`'s.
 */

/** A read as Convex's `useQuery` hands it: undefined while it loads, its error thrown. A session that cannot read is the frame's line, never thrown here. */
function rowsOf<T>(query: LifeosQuery<T>, session: LifeosSession): T | undefined {
  if (query.status === "failed" && session.client) throw new Error(query.error);
  return query.status === "ready" ? query.value : undefined;
}

/** A LifeOS project as the list reads it: its id, its name, and its state for Start's filing (TasksView `projectOfTask`). */
type Project = { _id: string; name: string; status?: string };

export function keptTasks(client: TasksClient, session: LifeosSession, sector: SectorKey): TasksClient {
  // The column's facts read the same query by the same arguments (tasks/facts.ts): one kept answer for both.
  const args = { sector };
  return {
    ...client,
    useOpenTasks: () => rowsOf(useLifeosQuery<Task[]>(session, "tasks:list", args), session),
    useProjectsById() {
      const rows = rowsOf(useLifeosQuery<Project[]>(session, "projects:list", args), session);
      return useMemo(() => rows && new Map(rows.map((p) => [p._id, p])), [rows]);
    },
  };
}

export function keptAgenda(client: AgendaClient, session: LifeosSession, sector: SectorKey): AgendaClient {
  return {
    ...client,
    useEvents(from, to) {
      // The arguments in the kit's own order, so the column's next-event read (tasks/facts.ts) shares today's answer.
      const rows = rowsOf(useLifeosQuery<AgendaEvent[]>(session, "events:range", { from, to, sector }), session);
      // The last range stands in while the next one loads, so a step forward never blanks the page (the kit's rule).
      // Kept in state, set while rendering when it changes (React's rule for a value from an earlier render).
      const [last, setLast] = useState<AgendaEvent[] | undefined>(undefined);
      if (rows && rows !== last) setLast(rows);
      return rows ?? last;
    },
  };
}
