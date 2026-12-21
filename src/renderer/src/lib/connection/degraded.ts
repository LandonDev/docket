import { useEffect, useState } from "react";
import { hostState, hostWords, type OwnLink } from "@shared/hostState";
import { registry } from "./registry";
import { useEnvironmentStatus, useEnvironments } from "./status";
import type { EnvironmentStatus, TransportState } from "./types";

/**
 * What the chrome says about an environment that is not open. A socket
 * that drops and returns inside the backoff must not flicker the thread
 * read-only, so connecting and reconnecting count only after a grace
 * period; a refused credential or a stopped environment shows at once.
 * The grace counts from when the link left open, not from when a control
 * mounted: a new draft on a host that has been away for a minute says so
 * at once (edges-38).
 */

/** Grace before showing "Reconnecting…": rides out a fast 1–2 s reconnect or a brief window stall. */
export const DEGRADED_GRACE_MS = 4_000;

export type Degraded = {
  kind: Exclude<TransportState, "open">;
  status: EnvironmentStatus;
};

export function degradedFor(status: EnvironmentStatus, sinceMs: number): Degraded | null {
  if (status.transport === "open") return null;
  if (status.transport === "unauthorized" || status.transport === "offline") return { kind: status.transport, status };
  return sinceMs >= DEGRADED_GRACE_MS ? { kind: status.transport, status } : null;
}

/** The host answered as another machine than the one this computer paired with (supervisor.ts `adopt`). */
export const identityChanged = (status: EnvironmentStatus): boolean => status.transport === "offline" && !!status.lastError?.startsWith("host identity changed");

const computerOffline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;

/** This window's link as the one state reads it (src/shared/hostState.ts `OwnLink`): the grace already applied. */
export function ownLinkOf(degraded: Degraded | null, since: number | null = null): OwnLink {
  if (!degraded) return { transport: "open" };
  const { status } = degraded;
  return { transport: degraded.kind, retryAt: status.nextRetryAt, downSince: since, wrongHost: identityChanged(status) };
}

const wordsOf = (name: string, degraded: Degraded, online: boolean, now?: number) =>
  hostWords(hostState({ id: "", name, link: ownLinkOf(degraded), online }), now);

/**
 * The one wording of a host's link that is not open (src/shared/hostState.ts `hostWords`), read by the connection line
 * and by the tooltip of every control held while the host is away. `now` adds the retry countdown to
 * the line; without it the words hold still (a tooltip, the composer's field). The transport's own text never shows.
 */
export function linkWords(name: string, degraded: Degraded, now?: number, online = !computerOffline()): string {
  return wordsOf(name, degraded, online, now).sentence;
}

/**
 * `linkWords` as a row's trailing fact, where the row already names the host (a settings row's end): the state's one word
 * ("Offline", "Signed out"), the host's name left out. No countdown: only the line over the composer ticks.
 */
export function linkFact(degraded: Degraded, online = !computerOffline()): string {
  return wordsOf("", degraded, online).word ?? "Online";
}

/** When this window's link to `id` left open, null while it is open or was never seen down. */
export const downSinceOf = (id: string): number | null => downSince.get(id) ?? null;

/** When each environment's link left open, kept from the registry itself so a control that mounts late reads it. */
const downSince = new Map<string, number>();
let watching = false;
function noteDown(): void {
  const now = Date.now();
  for (const [id, status] of registry.statuses()) {
    if (status.transport === "open") downSince.delete(id);
    else if (!downSince.has(id)) downSince.set(id, now);
  }
}
function watchDown(): void {
  if (watching || typeof registry.subscribe !== "function") return;
  watching = true;
  registry.subscribe(noteDown);
  noteDown();
}

/** `degradedFor` on this module's own clock, for a read outside React (a menu as it opens, a toast's presses):
 *  a link that left open inside the grace is not held yet, as the composer's line is not. */
export function degradedNow(id: string, status: EnvironmentStatus = registry.statusOf(id)): Degraded | null {
  watchDown();
  if (status.transport === "open") {
    downSince.delete(id);
    return null;
  }
  if (!downSince.has(id)) downSince.set(id, Date.now());
  return degradedFor(status, Date.now() - downSince.get(id)!);
}

/** The ms until the first of these links still inside its grace leaves it, null when none is: a reader outside
 *  React (`degradedNow`) reads again then. */
export function graceLeft(ids: Iterable<string | undefined>): number | null {
  let soonest: number | null = null;
  for (const id of ids) {
    if (!id) continue;
    const { transport } = registry.statusOf(id);
    const since = downSince.get(id);
    if ((transport !== "connecting" && transport !== "reconnecting") || since === undefined) continue;
    const left = DEGRADED_GRACE_MS - (Date.now() - since);
    if (left > 0 && (soonest === null || left < soonest)) soonest = left;
  }
  return soonest;
}

/** A count that steps when the first of these links still inside its grace leaves it: a reader outside React
 *  (`degradedNow`, `hostsHeld`) that keys on it reads again then. One timer, none while no link is in its grace. */
export function useGraceEnd(ids: readonly (string | undefined)[]): number {
  const [ended, setEnded] = useState(0);
  const key = ids.join("\n");
  useEffect(() => {
    const left = graceLeft(key.split("\n"));
    if (left === null) return;
    const timer = window.setTimeout(() => setEnded((n) => n + 1), left + 1);
    return () => window.clearTimeout(timer);
  });
  return ended;
}

export function useEnvironmentDegraded(id: string): Degraded | null {
  watchDown();
  const status = useEnvironmentStatus(id);
  const open = status.transport === "open";
  const [, tick] = useState(0);
  if (!open && !downSince.has(id)) downSince.set(id, Date.now());
  const since = open ? null : (downSince.get(id) ?? Date.now());
  useEffect(() => {
    if (open || since === null) return;
    const left = DEGRADED_GRACE_MS - (Date.now() - since);
    if (left < 0) return;
    const t = window.setTimeout(() => tick((n) => n + 1), left + 1);
    return () => window.clearTimeout(t);
  }, [open, since]);
  return degradedFor(status, since === null ? 0 : Date.now() - since);
}

/**
 * A control a host can only refuse while its link is not open is held: `held` is the tooltip (`linkWords`, no
 * countdown), null while the link is open or inside the grace. One subscription; nothing ticks.
 */
export function useHostHeld(environmentId: string | undefined): string | null {
  const degraded = useEnvironmentDegraded(environmentId ?? "");
  // A host the registry does not hold is no host this window links to: nothing is held on a guess.
  const environment = useEnvironments().find((e) => e.id === environmentId);
  return degraded && environment ? linkWords(environment.name, degraded) : null;
}

/** A host's name for the words, its id while the registry does not know it. */
export function useEnvironmentName(environmentId: string): string {
  return useEnvironments().find((e) => e.id === environmentId)?.name ?? environmentId;
}
