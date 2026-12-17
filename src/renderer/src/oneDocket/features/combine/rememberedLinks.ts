import { WorkspaceLinkSchema, type WorkspaceLink } from "@shared/contract-work-links";
import { jobHome, type GroupInput, type JobGroup } from "../../identity";
import type { Read } from "./links";

const prefix = "docket.oneDocket.links.v1.";
const rows = WorkspaceLinkSchema.array();

// The layout mounts before all computers have registered. Restore by wire ID
// so a local or web alias cannot carry links over to a different computer.
export function savedReads() {
  const saved = new Map<string, Read>();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const host = key.slice(prefix.length);
      try {
        const result = rows.safeParse(JSON.parse(localStorage.getItem(key) ?? "null"));
        if (result.success) saved.set(host, { state: "offline", rows: result.data.filter((row) => row.workHost === host) });
      } catch {
        // A damaged entry has no bearing on any other home.
      }
    }
  } catch {
    // Storage may be unavailable. The layout still holds this window's answers.
  }
  return saved;
}

export function saveLinks(host: string, links: WorkspaceLink[]) {
  if (host === "local" || host === "web") return;
  try {
    if (links.length) localStorage.setItem(prefix + host, JSON.stringify(links));
    else localStorage.removeItem(prefix + host);
  } catch {
    // A full or unavailable store must not interrupt the subscription.
  }
}

// An unreachable home may leave a live copy lower in the home order.
// Preserve its confirmed membership for display only. Never make it writable.
export function offlineLinks(job: JobGroup, input: GroupInput, reads: ReadonlyMap<string, Read>) {
  const wire = (id: string) => input.hostIds?.get(id) ?? id;
  const marks = new Set(job.copies.flatMap((copy) => copy.home ? [copy.home] : []));
  const candidates = job.copies.filter((copy) => !copy.home
    && (!input.reachable.has(copy.environmentId) || !input.workOn.has(copy.environmentId))
    && reads.get(wire(copy.environmentId))?.rows.some((row) => row.workWorkspaceId === copy.id));
  if (candidates.length) {
    const ids = candidates.map((copy) => copy.environmentId);
    const preferred = jobHome(job.copies, {
      ...input, reachable: new Set([...input.reachable, ...ids]), workOn: new Set([...input.workOn, ...ids]),
    });
    // Before the first hello the window may not yet know which host is the box.
    const home = !input.box && !marks.size && candidates.length === 1 ? candidates[0] : preferred;
    if (home && candidates.includes(home)) {
      const rows = reads.get(wire(home.environmentId))!.rows.filter((row) => row.workWorkspaceId === home.id);
      return { id: home.environmentId, rows };
    }
  }

  // A stand-in may be the only copy at launch. Its mark names the wire
  // host, while the sector identifies the job without its native ID.
  if (job.home || marks.size !== 1) return null;
  const [host] = marks;
  const links = reads.get(host)?.rows.filter((row) => row.workSector && job.key === `job:${row.workSector}`);
  if (!links?.length) return null;
  const id = [...(input.hostIds ?? [])].find(([, value]) => value === host)?.[0] ?? host;
  return { id, rows: links };
}
