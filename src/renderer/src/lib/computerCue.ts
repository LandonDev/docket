import { useMemo } from "react";
import { useStore } from "zustand";
import type { ComputerSessionRow } from "@server/shared/contract-computer";
import { treeIds } from "./activity";
import { computerSessionsStore, useComputerEntries, type ComputerEntry } from "./computerSessions";
import { useSessionMeta, useSessionMetasWhen } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/**
 * The title bar's computer cue (docs/LAYOUT.md "The right side"), from the live rows alone. It is first-paint code:
 * the Computer section's reads and the journal (lib/computerSection.ts, lib/computerHistory.ts) ride the panel's chunk.
 */

/** What a live session does now: waits on the person, is held in line, works, or is between calls. */
export function nowState(row: Pick<ComputerSessionRow, "running" | "asking">): "waiting" | "queued" | "working" | null {
  if (row.asking) return "waiting";
  if (row.running?.held) return "queued";
  return row.running ? "working" : null;
}

/** The drawable entries, the one that acted last first: its window is the one the section follows. */
export function drawable(entries: readonly ComputerEntry[]): ComputerEntry[] {
  return entries.filter((e) => e.previewable).sort((a, b) => b.row.lastCallAt - a.row.lastCallAt);
}

/** The ids of a thread's tree, the same set while the tree is the same: a push that moves no thread in or out changes nothing downstream. */
function useTree(threadId: string | null, metas: readonly SessionMeta[]): ReadonlySet<string> {
  const ids = threadId ? [...treeIds(threadId, metas)].join("\n") : "";
  return useMemo(() => new Set(ids ? ids.split("\n") : []), [ids]);
}

/** What the title bar's computer cue says (chrome/ComputerCue.tsx). */
export interface ComputerCue {
  /** the loudest of the live sessions: a card waits, a step is held, or it works */
  state: "working" | "waiting" | "queued";
  /** the cue's words: "Using TextEdit", "Needs you", "Waiting for the Mac" */
  label: string;
  /** the plain form, for its tooltip and name: "Computer use: Clicking Save in TextEdit" */
  line: string;
}

const LOUDNESS = { waiting: 2, queued: 1, working: 0 } as const;

/**
 * The cue for the live sessions this desktop can draw; null with none. One
 * that waits on the person leads, then one held in line, then the one that
 * acted last. It reads the live rows alone, so it needs no panel mounted.
 */
export function computerCue(entries: readonly ComputerEntry[]): ComputerCue | null {
  const live = drawable(entries);
  if (!live.length) return null;
  const loud = (e: ComputerEntry): number => LOUDNESS[nowState(e.row) ?? "working"];
  const lead = live.reduce((best, e) => (loud(e) > loud(best) ? e : best));
  const state = nowState(lead.row) ?? "working";
  const app = lead.row.apps[0];
  // several sessions at work in different apps: the cue counts them, so its words do not change with every call
  const apps = new Set(live.map((e) => e.row.apps[0]?.name).filter(Boolean));
  const using = apps.size > 1 ? `Using ${apps.size} apps` : app ? `Using ${app.name}` : "Using the Mac";
  // what it does now in the host's words; between calls, the window it is in
  const doing = lead.row.asking?.line ?? lead.row.running?.words ?? (app ? (app.window ? `${app.window} in ${app.name}` : app.name) : "Starting");
  // a hold is for the Mac only when its own line says so (a clipboard wait, a wait for the thread, are not)
  const held = lead.row.running?.words.startsWith("Waiting for the Mac") ? "Waiting for the Mac" : "Waiting";
  return { state, label: state === "waiting" ? "Needs you" : state === "queued" ? held : using, line: `Computer use: ${doing}` };
}

/** The cue for the thread a pane shows: its tree's live sessions, live. */
export function useComputerCue(threadId: string | null): ComputerCue | null {
  const meta = useSessionMeta(threadId ?? "");
  const host = threadId ? meta?.environmentId : undefined;
  // The cue sits in every thread's title bar: it hears the metas only while its host has a live computer session.
  const hostLive = useStore(computerSessionsStore, (s) => (host ? (s.byHost[host]?.length ?? 0) > 0 : false));
  const metas = useSessionMetasWhen(hostLive);
  const tree = useTree(threadId, metas);
  const entries = useComputerEntries(tree, host);
  return useMemo(() => computerCue(entries), [entries]);
}
