import type { WorkspaceLink } from "@shared/contract-work-links";
import { jobHome, type GroupInput, type JobGroup } from "../../identity";
import type { Read } from "./links";

const prefix = "docket.oneDocket.links.v1.";

const isId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 200;
const isName = (v: unknown): v is string => typeof v === "string" && v.length <= 200;
const isSector = (v: unknown): v is string | null =>
  v === null || (typeof v === "string" && v.length >= 1 && v.length <= 64);

/** Runtime validator matching `WorkspaceLinkSchema.array()` without pulling Zod into OneApp boot. */
export function parseSavedLinks(raw: unknown): WorkspaceLink[] | null {
  if (!Array.isArray(raw)) return null;
  const out: WorkspaceLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const r = item as Record<string, unknown>;
    if (
      !isId(r.id) ||
      !isId(r.workHost) ||
      !isId(r.workWorkspaceId) ||
      !isName(r.workName) ||
      !isSector(r.workSector) ||
      (r.sectorOwner !== undefined && typeof r.sectorOwner !== "string") ||
      !isId(r.codeHost) ||
      !isId(r.codeWorkspaceId) ||
      !(r.codeLinkId === null || isId(r.codeLinkId)) ||
      !isName(r.codeName) ||
      typeof r.madeAt !== "number" ||
      !Number.isSafeInteger(r.madeAt) ||
      r.madeAt < 0
    ) {
      return null;
    }
    out.push({
      id: r.id,
      workHost: r.workHost,
      workWorkspaceId: r.workWorkspaceId,
      workName: r.workName,
      workSector: r.workSector,
      ...(r.sectorOwner !== undefined ? { sectorOwner: r.sectorOwner } : {}),
      codeHost: r.codeHost,
      codeWorkspaceId: r.codeWorkspaceId,
      codeLinkId: r.codeLinkId,
      codeName: r.codeName,
      madeAt: r.madeAt,
    });
  }
  return out;
}

// The layout mounts before all computers have registered. Restore by wire ID
// so a local or web alias cannot carry links over to a different computer.
export function savedReads() {
  const saved = new Map<string, Read>();
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const host = key.slice(prefix.length);
      try {
        const parsed = parseSavedLinks(JSON.parse(localStorage.getItem(key) ?? "null"));
        if (parsed) saved.set(host, { state: "offline", rows: parsed.filter((row) => row.workHost === host) });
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
    && !input.reachable.has(copy.environmentId)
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
  return input.reachable.has(id) ? null : { id, rows: links };
}
