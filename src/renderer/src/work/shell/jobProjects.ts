import { useMemo } from "react";
import type { SectorKey } from "@shared/work";
import { projectOrder } from "work-kit/projects/order";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import type { ColumnProject } from "./columnProjects";
import { HOLD, useLifeosQuery, useLifeosSession } from "./lifeos";

/** The statuses whose projects a job lists: what is still under way. */
const LISTED = new Set(["backlog", "active", "paused"]);

type LifeosProject = { _id: string; name: string; status: string; targetDate?: number | null; _creationTime?: number };

/**
 * LifeOS's projects of one sector as the column lists them: still under way, oldest first (the order the Projects
 * view keeps inside a state, and the column's order between equal targets), each with its state and its target
 * date, from which the column sorts and folds its rows (work/shell/columnModel.ts `workProjectRows`).
 */
export function columnProjects(rows: readonly LifeosProject[]): ColumnProject[] {
  return rows
    .filter((p) => LISTED.has(p.status))
    .map((p) => ({ id: p._id, name: p.name, status: p.status, targetDate: p.targetDate ?? null, createdAt: p._creationTime ?? 0 }))
    .sort(projectOrder)
    .map(({ id, name, status, targetDate }) => ({ id, name, status, targetDate }));
}

/** A job's live LifeOS projects, read while the caller is mounted: Classic's column head, and One Docket's place
 *  control, which has no column to read them for it. `rows` is null until LifeOS answers, and for a job with no sector. */
export function useJobProjects(job: Pick<WorkspaceMeta, "environmentId" | "sector"> | null | undefined): { rows: ColumnProject[] | null; reading: boolean } {
  const sector = (job?.sector ?? null) as SectorKey | null;
  const session = useLifeosSession((sector && job?.environmentId) || "", sector);
  const listed = useLifeosQuery<LifeosProject[]>(session, "projects:list", sector ? { sector } : {}, HOLD);
  const rows = useMemo(() => (sector && listed.status === "ready" ? columnProjects(listed.value) : null), [sector, listed]);
  return { rows, reading: !!sector && listed.status === "loading" };
}
