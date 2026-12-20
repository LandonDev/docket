import type { SessionMeta } from "../../../lib/tcserver/types";
import { clockTime } from "../../../lib/duration";
import { dayLabel } from "./timelineModel";

/**
 * What the master is doing this moment, from the host's own record of it (its `busyWith`, its activity), for the line
 * under its status in the board's head: what it runs or waits on ("Running the whole suite", "Waiting on Phone fix"),
 * the tool in hand in the app's words ("Reading a report", "Thinking"), else "Idle since 3:40 PM". It costs the master
 * nothing: the master writes the why in its status, and the host fills the minutes between. Never a path, a command
 * or an id: a line that names one says its verb with a plain object in place of the name. Null when the master is in
 * no state worth a line (a thread not yet started, one stopped or failed: the board says those), and when the
 * status already says it. Pure, so the head and its tests read the same rules.
 */
export type LiveMeta = Pick<SessionMeta, "status" | "updatedAt"> & Partial<Pick<SessionMeta, "activity" | "statusDetail" | "busyWith" | "lastEventAt">>;

/** How long a live line stays once drawn, so a tool call of a moment never flashes past him. */
export const LIVE_HOLD_MS = 2_500;

/** The object a verb takes when the name after it is a path, a command or an id. */
const PLAIN_OBJECT: Readonly<Record<string, string>> = {
  Reading: "a file",
  Editing: "a file",
  Running: "a command",
  Waiting: "on a thread",
  Searching: "",
};

/** A word that is a path, a command's flag or setting, a file name or an id. */
const NAMES_A_THING = /[/\\~`$|<>]|^-|=|\.[a-z0-9]{1,5}$|^[0-9a-f]{8,}$|^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\d/i;

/** A report the master reads: a hand-off, report or findings file in markdown, said as what it is. */
const REPORT = /(handoff|hand-off|report|findings)[^/\\]*\.md$/i;

/** The host's line said without a path, command or id. */
export function plainLive(line: string): string {
  const text = line.trim().replace(/\s+/g, " ");
  if (!text) return "";
  const [verb, ...rest] = text.split(" ");
  const about = rest.join(" ");
  if (verb === "Reading" && REPORT.test(about) && rest.length === 1) return "Reading a report";
  // A one-word object after Running is the command itself ("Running bun"): the host's describeTool lead.
  const named = rest.some((w) => NAMES_A_THING.test(w.replace(/[,.;:]$/, ""))) || (verb === "Running" && rest.length === 1);
  if (!named) return text;
  const plain = PLAIN_OBJECT[verb!];
  if (plain === undefined) return "Working";
  return plain ? `${verb} ${plain}` : verb!;
}

/** Whether a master in this state has a live line at all: a stopped or failed one has none, and the head keeps no
 *  room for it. One in a live state keeps the room while its line repeats the status, so the head never jumps. */
export function livesOn(status: LiveMeta["status"]): boolean {
  return ["running", "starting", "watching", "waiting", "paused", "idle", "done"].includes(status);
}

/** Words too small to tell two sentences apart. */
const SMALL = new Set(["a", "an", "the", "on", "of", "to", "in", "for", "and", "its", "it", "is"]);
const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !SMALL.has(w));

/** The live line for a master's meta at `now`; `said` is its newest status. The line stays away while the status
 *  already holds every word of it ("Waiting on Phone fix" under "Waiting on the phone fix; the slow load is next."). */
export function liveLine(meta: LiveMeta, now: number, said?: string | null, locale?: string): string | null {
  const line = lineOf(meta, now, locale);
  if (!line) return null;
  const status = new Set(wordsOf(said ?? ""));
  const words = wordsOf(line);
  return words.length > 0 && words.every((w) => status.has(w)) ? null : line;
}

function lineOf(meta: LiveMeta, now: number, locale?: string): string | null {
  switch (meta.status) {
    case "running":
    case "starting":
    case "watching": {
      const host = meta.busyWith?.line || meta.statusDetail || meta.activity || (meta.status === "watching" ? "Watching its threads" : "Thinking");
      return plainLive(host) || null;
    }
    case "waiting":
      return "Waiting for your answer";
    case "paused":
      return "Paused";
    case "idle":
    case "done": {
      const at = meta.lastEventAt ?? meta.updatedAt;
      const day = dayLabel(at, now, locale);
      return `Idle since ${day === "Today" ? clockTime(at, locale) : day === "Yesterday" ? "yesterday" : day}`;
    }
    default:
      return null;
  }
}
