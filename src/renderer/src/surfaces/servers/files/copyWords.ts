import type { ServersState, ServerTransfer, TransferPlace } from "@shared/contract-servers";
import type { ThreadState } from "../../../components/ui/status";
import { formatBytes } from "../../../lib/attachmentUpload";
import type { Computer } from "./desk";
import { nameOf } from "./paths";

/** How a copy is said: what goes where, how fast, how long still, and what holds it. */

export type Copy = ServerTransfer;
export interface Names {
  servers: ServersState["servers"];
  computers: readonly Computer[];
}
export function placeName(place: TransferPlace, { servers, computers }: Names): string {
  if (place.at === "server") return servers.find((s) => s.id === place.serverId)?.name ?? "a server that is gone";
  return computers.find((c) => {
    const at = c.files.place("/");
    return at?.at === "computer" && at.env === place.env;
  })?.files.name ?? "another computer";
}
export const copyName = (t: Copy): string => (t.from.length === 1 ? nameOf(t.from[0]!.file) : `${nameOf(t.from[0]!.file)} and ${t.from.length - 1} more`);
export function copyRoute(t: Copy, names: Names): string {
  const [from, to] = [placeName(t.from[0]!, names), placeName(t.to, names)];
  return from === to ? `on ${to}` : `${from} to ${to}${goesRound(t) ? ", through Docket" : ""}`;
}
/** Two servers that do not reach each other: the bytes come through here. A small file always does, and says nothing. */
export const goesRound = (t: Copy): string | null => (t.route === "through" && t.routeWhy) || null;
export const copyLive = (t: Copy): boolean => t.state === "running" || t.state === "queued" || t.state === "waiting";
export const copyOver = (t: Copy): boolean => t.state === "done" || t.state === "failed" || t.state === "stopped";

export const percentOf = (t: Copy): number | null => (t.totalBytes === null ? null : t.totalBytes === 0 ? 100 : Math.min(100, Math.floor((t.bytes / t.totalBytes) * 100)));
export const speedWords = (t: Copy): string => {
  const speed = t.bytesPerSecond ?? 0;
  return speed <= 0 ? "" : speed >= 1024 * 1024 && speed < 100 * 1024 * 1024 ? `${(speed / 1024 / 1024).toFixed(1)} MB/s` : `${formatBytes(speed)}/s`;
};
export function leftWords(t: Copy): string {
  if (t.totalBytes === null || !t.bytesPerSecond) return "";
  const s = Math.ceil(Math.max(0, t.totalBytes - t.bytes) / t.bytesPerSecond);
  if (s < 60) return `${Math.max(1, s)} s left`;
  if (s < 3600) return `${Math.ceil(s / 60)} min left`;
  const h = Math.floor(s / 3600);
  return h < 24 ? `${h} h ${Math.round((s % 3600) / 60)} min` : "over a day";
}

const MARKS: Record<Copy["state"], [ThreadState, string]> = {
  running: ["working", "Copying"],
  queued: ["queued", "Waiting"],
  waiting: ["waiting", "Needs you"],
  clash: ["waiting", "Needs you"],
  paused: ["paused", "Paused"],
  failed: ["failed", "Failed"],
  stopped: ["stopped", "Stopped"],
  done: ["done", "Copied"],
};
/** The mark a copy shows where no bar moves, and the fact beside it. */
export function copyMark(t: Copy): { state: ThreadState; word: string; detail: string } {
  // it goes on by itself once the line or the computer is back
  if (t.state === "running" && t.error) return { state: "queued", word: "Waiting", detail: t.error };
  const [state, word] = MARKS[t.state];
  const detail =
    t.state === "clash" ? `${t.clashes.length === 1 ? `“${t.clashes[0]}” is` : `${t.clashes.length === 100 ? "100 or more" : t.clashes.length} names are`} already there`
    : t.state === "waiting" ? "An agent asks to copy"
    : t.state === "running" ? "Counting"
    : t.state === "paused" ? (percentOf(t) === null ? "" : `${percentOf(t)}%`)
    : t.state === "done" ? (t.error ?? formatBytes(t.bytes))
    : (t.error ?? "");
  return { state, word, detail };
}

/** "2 copying, 1 failed": what the closed list says of itself. */
export function copiesSum(all: readonly Copy[]): string {
  const live = all.filter(copyLive).length;
  const asks = all.filter((t) => t.state === "clash").length;
  const paused = all.filter((t) => t.state === "paused").length;
  const failed = all.filter((t) => t.state === "failed").length;
  const stopped = all.filter((t) => t.state === "stopped").length;
  const words = [live ? `${live} copying` : "", asks ? `${asks} ${asks === 1 ? "needs" : "need"} you` : "", paused ? `${paused} paused` : "", failed ? `${failed} failed` : "", stopped ? `${stopped} stopped` : ""].filter(Boolean);
  return words.join(", ") || (all.length ? "All done" : "");
}
/** Newest first, with what still moves or asks above what ended. */
export const copiesInOrder = (all: readonly Copy[]): readonly Copy[] => [...all].sort((a, b) => Number(copyOver(a)) - Number(copyOver(b)) || b.startedAt - a.startedAt);
