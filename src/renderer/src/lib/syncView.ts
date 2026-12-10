import type { ComputerKind, HostKind } from "@shared/computerKind";
import { mayAct, actingKind } from "@shared/computerKind";
import { ACCOUNT_PICK, SYNC_POLICY, policyKindWords, type PolicyComputer, type SyncPolicyKind, type SyncPolicyValue } from "@shared/syncPolicy";
import { syncRank, type SyncState } from "@shared/syncState";
import { syncKindWords, type SyncComputer, type SyncStatus } from "@shared/syncStatus";
import type { ThreadState } from "../components/ui/status";

/**
 * The Computers place's Sync view (docs/DESIGN.md "Computers", "Sync"; plan-CX-KHTVYn5-u L3): a row a computer, a
 * column a kind of state, a cell one glyph. What a cell holds, says and offers is decided here, apart from the table
 * that draws it, so each rule is tested once.
 */

/** A column: the sync records it folds, and the sync option its choice sets (null: a pick made elsewhere, or none). */
export type SyncColumn = {
  id: "accounts" | "skills" | "addons" | "rules" | "harness" | "memory" | "projects" | "checkouts" | "looks";
  /** The heading. */
  label: string;
  /** Its name in a sentence's lead: a cell's tip, its menu's heading. */
  name: string;
  kinds: readonly string[];
  policy: SyncPolicyKind | null;
};

export const SYNC_COLUMNS: readonly SyncColumn[] = [
  { id: "accounts", label: "Accounts", name: "Accounts", kinds: ["accounts"], policy: null },
  { id: "skills", label: "Skills", name: "Skills", kinds: ["skills"], policy: "shared" },
  { id: "addons", label: "Add-ons", name: "Add-ons", kinds: ["addons"], policy: "shared" },
  { id: "rules", label: "Rules", name: "Rules and defaults", kinds: ["rules"], policy: "shared" },
  { id: "harness", label: "Agent settings", name: "Agent settings", kinds: ["harness"], policy: "harness" },
  { id: "memory", label: "Memory", name: "Agents' memory", kinds: ["memory"], policy: "memory" },
  { id: "projects", label: "Projects", name: "Project settings", kinds: ["projects", "links"], policy: "shared" },
  { id: "checkouts", label: "Checkouts", name: "Checkouts", kinds: ["checkouts"], policy: null },
  // Themes and models keep no record: they go at once both ways while the link is up (shared/appearanceSync.ts).
  { id: "looks", label: "Looks", name: "Themes and models", kinds: [], policy: "looks" },
];

/** Whether a kind of state reaches a kind of computer at all: an empty cell where it does not. */
export function columnApplies(column: SyncColumn, kind: ComputerKind): boolean {
  if (column.id === "accounts") return ACCOUNT_PICK[kind] !== "none";
  if (column.id === "checkouts") return kind === "giver" || kind === "own";
  const limit = column.policy ? SYNC_POLICY[column.policy][kind] : null;
  return !!limit && !(limit.allowed.length === 1 && limit.allowed[0] === "off");
}

/** One cell: its state (null where it applies and nothing has reported yet), the record it shows, and whether it
 *  applies to the computer at all. */
export type SyncCell = { applies: boolean; state: SyncState | null; record: SyncStatus | null };

/**
 * A computer's cell for a column: the worst of the records it folds that is on (an off record says off only when
 * every one is), Looks from its option and the computer's link. A computer of no known kind (an old full key) shows
 * what it reports and nothing it does not.
 */
export function syncCell(column: SyncColumn, computer: Pick<SyncComputer, "records" | "link">, kind: ComputerKind | null, value?: SyncPolicyValue): SyncCell {
  const records = computer.records.filter((r) => column.kinds.includes(r.kind));
  const applies = kind ? columnApplies(column, kind) : records.length > 0 || (column.id === "looks" && value !== undefined);
  if (!applies) return { applies: false, state: null, record: null };
  if (column.id === "looks") return { applies, record: null, state: value === undefined ? null : value === "off" ? "off" : computer.link === "up" ? "in-step" : "offline" };
  const on = records.filter((r) => r.state !== "off");
  const pool = on.length ? on : records;
  const record = pool.reduce<SyncStatus | null>((worst, r) => (!worst || syncRank(r.state) < syncRank(worst.state) ? r : worst), null);
  return { applies, state: record?.state ?? null, record };
}

/** A cell's glyph in the status vocabulary (components/ui/status.tsx), which alone maps a state to a glyph and a tone;
 *  `off` is the dash and an unreported cell draws nothing. Held agent settings need him, as a conflict does. */
export function cellMark(state: SyncState | null, held = false): ThreadState | "off" | null {
  if (held) return "waiting";
  switch (state) {
    case "in-step":
      return "done";
    case "syncing":
      return "working";
    case "behind":
      return "queued";
    case "conflict":
      return "waiting";
    case "failed":
    case "not-allowed":
      return "failed";
    case "offline":
      return "idle";
    case "off":
      return "off";
    case null:
      return null;
  }
}

/** The state in a phrase after the kind's name. */
function statePhrase(cell: SyncCell): string {
  const r = cell.record;
  switch (cell.state) {
    case "in-step":
      return "in step";
    case "syncing":
      return "syncing";
    case "behind":
      return r?.detail ?? (r?.pending ? `${r.pending} behind` : "behind");
    case "conflict":
      return r?.pending === 1 || !r?.pending ? "1 conflict copy" : `${r.pending} conflict copies`;
    case "failed":
      return r?.detail ?? "failed";
    case "not-allowed":
      return "the box does not allow it";
    case "offline":
      return "offline";
    case "off":
      return "off";
    case null:
      return "no word from it yet";
  }
}

/** A cell said in words, for its tip, its accessible name and its menu's heading: "Agents' memory, 3 behind, last
 *  synced 2m ago". Held files lead, since they wait for his press. */
export function cellWords(column: SyncColumn, cell: SyncCell, ago: (at: number) => string, held?: { files: number; from: string } | null): string {
  if (held) return `${column.name}, ${held.files} ${held.files === 1 ? "file" : "files"} from ${held.from} waiting for you`;
  const parts = [column.name, statePhrase(cell)];
  if (cell.record?.at && cell.state !== "off") parts.push(`last synced ${ago(cell.record.at)}`);
  return parts.join(", ");
}

/** The values a computer's cell offers, the one it holds, and the group's heading; null where there is no choice here:
 *  a pick made elsewhere, a value fixed for its kind, or a row this window may not set. */
export function cellChoice(
  column: SyncColumn,
  cell: SyncCell,
  policy: PolicyComputer | undefined,
  me: HostKind | null,
): { heading: string; value: SyncPolicyValue; values: readonly SyncPolicyValue[] } | null {
  if (!column.policy || !policy || !me) return null;
  if (!mayAct(actingKind(me), policy.kind, "syncPolicy")) return null;
  const values = policy.allowed[column.policy];
  if (values.length < 2) return null;
  // A leg its own switch keeps off reads off, whatever the row says: the choice turns that switch on.
  const value = cell.state === "off" ? "off" : policy.row[column.policy];
  return { heading: policyKindWords(column.policy), value, values };
}

/** Whether this window may ask a computer to sync now; an unknown kind on either side leaves it to the box. */
export function maySyncNow(me: HostKind | null, target: ComputerKind | null): boolean {
  return !me || !target || mayAct(actingKind(me), target, "syncNow");
}

/** Under 48rem the table stacks; past eight computers it gets a find field. */
export const FIND_PAST = 8;

/** The computers a find field keeps: every word he typed in the name. */
export function findComputers<T extends { name: string }>(computers: readonly T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? computers.filter((c) => words.every((w) => c.name.toLowerCase().includes(w))) : [...computers];
}

/** "the box", "the box and PURDUE-LT", "the box, PURDUE-LT and MacBook Air". */
export function namesWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "1 note differs. Both copies are kept.": the conflict copies in his words. */
export const conflictWords = (count: number): string =>
  count === 1 ? "1 note differs. Both copies are kept." : `${count} notes differ. Both copies of each are kept.`;

/** "Agent settings and skills": kinds joined as a sentence, the first capitalised and the rest in lower case. */
const kindsWords = (records: readonly SyncStatus[]): string =>
  capital(namesWords(records.map((r, i) => (i === 0 ? syncKindWords(r.kind) : syncKindWords(r.kind).toLowerCase()))));

/**
 * One computer's sync as one line, the Sync row's on its page: what is off says nothing, the worst of the rest leads
 * ("Syncing…", "Offline", the conflict copies, "Skills behind"), else "In step, synced 2m ago". A failure or a refusal
 * is the row's red line, named by its kind.
 */
export function syncRowWords(records: readonly SyncStatus[], ago: (at: number) => string): { words: string | null; error: string | null } {
  const on = records.filter((r) => r.state !== "off");
  if (on.length === 0) return { words: "Nothing syncs", error: null };
  const failed = on.find((r) => r.state === "failed" || r.state === "not-allowed");
  const error = !failed ? null : failed.state === "not-allowed" ? `${syncKindWords(failed.kind)}: the box does not allow it` : `${syncKindWords(failed.kind)}: ${failed.detail ?? "failed"}`;
  const rest = on.filter((r) => r.state !== "failed" && r.state !== "not-allowed");
  const of = (state: SyncStatus["state"]): SyncStatus[] => rest.filter((r) => r.state === state);
  const conflict = of("conflict")[0];
  const at = Math.max(0, ...rest.map((r) => r.at ?? 0));
  const words =
    rest.length === 0 ? null
    : of("syncing").length ? "Syncing…"
    : of("offline").length === rest.length ? "Offline"
    : conflict ? conflictWords(conflict.pending ?? 1)
    : of("behind").length ? `${kindsWords(of("behind"))} behind`
    : of("offline").length ? `${kindsWords(of("offline"))} offline`
    : at ? `In step, synced ${ago(at)}`
    : "In step";
  return { words, error };
}
