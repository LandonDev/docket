import { AGENT_APPS, type AgentAppId } from "@shared/agentApps";
import type { DoctorReport } from "@shared/contract";
import { FLEET_APPS, type FleetItem, type Hold, type PlanApp, type PlanComputer, type WantView } from "@shared/fleetWant";
import type { HostKind } from "@shared/computerKind";
import type { HostState } from "@shared/hostState";

/**
 * The Computers place's Updates view (docs/DESIGN.md "Computers", "Updates"; shared/fleetWant.ts): a row a computer, a
 * column Docket and each agent app some computer has. These are its rules, kept apart from the drawing so they are
 * tested whole.
 */

/** An agent app's column: present once any computer has it installed (Antigravity's is absent until one does). */
export function appColumns(rows: readonly (Partial<Record<string, DoctorReport>> | undefined)[]): AgentAppId[] {
  return FLEET_APPS.filter((id) => rows.some((r) => r?.[id]?.found));
}

/** An app's short name as the column heads it. */
export const appName = (id: AgentAppId): string => AGENT_APPS[id].name;

/** The name of a thing being updated, in a sentence. */
export const itemName = (item: FleetItem): string => (item === "docket" ? "Docket" : appName(item));

/** What a cell says, before it is drawn. */
export type UpdateCell =
  /** Its version, and the newer one when one is out. */
  | { is: "version"; version: string; newer?: string; command?: string; why?: string }
  | { is: "missing" }
  /** Not read: offline, or not answered yet. */
  | { is: "unknown" }
  /** It is being brought to the newest: `words` say where it stands. */
  | { is: "updating"; version: string | null; words: string };

/** Docket's cell on a computer: what it runs and the newer release on its way, if any. The box's newer one is master's
 *  version while it is behind, else how far behind it is. */
export function docketCell(state: Pick<HostState, "docket">, box: { behind: number | null; master: string | null } | null): UpdateCell {
  const docket = state.docket;
  if (!docket) return { is: "unknown" };
  if (box) return box.behind && box.behind > 0 ? { is: "version", version: docket.version, newer: box.master ?? behindWords(box.behind) } : { is: "version", version: docket.version };
  const update = docket.update;
  const newer = update && update.phase !== "failed" ? (update.quick ? "quick update" : update.version) : undefined;
  return { is: "version", version: docket.version, ...(newer ? { newer } : {}) };
}

const behindWords = (n: number): string => `${n} ${n === 1 ? "release" : "releases"} behind`;

/** An agent app's cell from its Doctor row. */
export function appCell(row: DoctorReport | undefined): UpdateCell {
  if (!row) return { is: "unknown" };
  if (!row.found || !row.version) return { is: "missing" };
  const u = row.update;
  if (!u?.behind) return { is: "version", version: row.version };
  return {
    is: "version",
    version: row.version,
    ...(u.newest ? { newer: u.newest } : {}),
    ...(!u.canUpdate && u.command ? { command: u.command } : {}),
    ...(!u.canUpdate && u.why ? { why: u.why } : {}),
  };
}

/** A cell while its want is open: the spinner and where it stands, in its tip. */
export function wantedCell(cell: UpdateCell, item: FleetItem, want: WantView | undefined, online: boolean): UpdateCell {
  const wanted = item === "docket" ? !!want?.docket : !!want?.apps?.includes(item);
  if (!wanted) return cell;
  const version = cell.is === "version" || cell.is === "updating" ? cell.version : null;
  const words = !online
    ? "Updates when it is back"
    : item === "docket" && want?.gated
      ? "Waits for the computers before it"
      : item === "docket" && want?.docket?.when === "idle"
        ? "Installs when it is idle"
        : `Updating ${itemName(item)}`;
  return { is: "updating", version, words };
}

/** A computer's held versions, as its row says them: "Held: 1.0.515 failed on Mac mini". Every computer but the one it
 *  failed on holds it. */
export function heldWords(holds: readonly Hold[], environmentId: string, nameOf: (id: string) => string): string | null {
  const mine = holds.filter((h) => h.failedOn !== environmentId);
  if (!mine.length) return null;
  return `Held: ${mine.map((h) => `${h.item === "docket" ? "" : `${itemName(h.item)} `}${h.version} failed on ${nameOf(h.failedOn)}`).join("; ")}`;
}

/** A computer as `planUpdate` reads it. */
export function planComputer(input: {
  id: string;
  name: string;
  kind: HostKind | "box";
  state: Pick<HostState, "own" | "link" | "docket" | "threads">;
  behind: number | null;
  master: string | null;
  rows: Partial<Record<string, DoctorReport>> | undefined;
}): PlanComputer {
  const { state } = input;
  // The box, or a worker with the box's updater: brought to master, not to a release of its own.
  const box = input.kind === "box" || !!state.docket?.deploys;
  const docket = docketCell(state, box ? { behind: input.behind, master: input.master } : null);
  const apps: PlanApp[] | null = input.rows
    ? FLEET_APPS.flatMap((id) => {
        const row = input.rows?.[id];
        if (!row?.found) return [];
        const u = row.update;
        return [{ id, name: appName(id), version: row.version ?? null, ...(u?.newest ? { newest: u.newest } : {}), behind: !!u?.behind, canUpdate: !!u?.canUpdate, ...(u?.command ? { command: u.command } : {}), ...(u?.why ? { why: u.why } : {}) }];
      })
    : null;
  return {
    environmentId: input.id,
    name: input.name,
    kind: input.kind,
    online: state.link.is === "online",
    here: state.own,
    docket: {
      version: docket.is === "version" ? docket.version : (state.docket?.version ?? ""),
      ...(box ? (input.master && (input.behind ?? 0) > 0 ? { newer: input.master } : {}) : docket.is === "version" && docket.newer ? { newer: docket.newer } : {}),
      // A Mac or a PC whose facts carry its updater updates itself (D2); the box deploys.
      canUpdate: box ? true : state.docket?.whenIdle !== undefined,
      ...(box ? { behind: input.behind ?? 0 } : {}),
    },
    apps,
    running: state.threads?.running ?? 0,
  };
}

/** The dialog's line for what pauses: "3 running threads pause on Mac mini and 1 on Gaming PC, then resume". */
export function pausesWords(rows: readonly { name: string; pauses: number }[]): string | null {
  const where = rows.filter((r) => r.pauses > 0);
  if (!where.length) return null;
  const [first, ...rest] = where;
  const head = `${first.pauses} running ${first.pauses === 1 ? "thread pauses" : "threads pause"} on ${first.name}`;
  const tail = rest.map((r) => `${r.pauses} on ${r.name}`);
  const all = tail.length ? `${head}${tail.length > 1 ? `, ${tail.slice(0, -1).join(", ")}` : ""} and ${tail.at(-1)}` : head;
  return `${all}, then ${where.length === 1 && first.pauses === 1 ? "resumes" : "resume"}.`;
}
