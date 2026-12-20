import { useCallback, useEffect, useRef, useState } from "react";
import type { RunningReport, RunningScope, RunningStopAnswer } from "@shared/running";
import { useDocumentVisible } from "../../../hooks/paneVisibility";
import { registry } from "../../../lib/connection/registry";
import { useEnvironmentStatuses } from "../../../lib/connection/status";
import { lacksMethod } from "../../../surfaces/settings/computers/read";

/**
 * What runs on some computers, for one scope (docs/agents/what-is-running.md "The screens"): each read with
 * `running.get` every RUNNING_POLL_MS while the window is in view, and never otherwise, as the Load section reads
 * `load.get`. One read is out per computer at a time, so a slow machine gets no queue. A Stop reads again at once.
 */

/** One computer's answer, or why there is none: `waiting` before the first, `out` with no link, `old` on a Docket
 *  from before the read, `silent` when it stopped answering. */
export type RunningRead = { hostId: string; state: "ok" | "waiting" | "out" | "old" | "silent"; report?: RunningReport };

export const RUNNING_POLL_MS = 5_000;
/** An answer older than this is no current picture of the machine. */
export const RUNNING_STALE_MS = 15_000;

type Kept = { state: RunningRead["state"]; report?: RunningReport; at: number };

export function useRunning(hostIds: readonly string[], scope: RunningScope): { reads: RunningRead[]; refresh: () => void } {
  const statuses = useEnvironmentStatuses();
  const visible = useDocumentVisible();
  const [kept, setKept] = useState<ReadonlyMap<string, Kept>>(new Map());
  const [now, setNow] = useState(() => performance.now());
  const [nudge, setNudge] = useState(0);
  const out = useRef(new Map<string, number>());
  const asked = useRef(0);
  const ids = [...new Set(hostIds)].join("\0");
  const key = JSON.stringify(scope);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    const pending = out.current;
    const settle = (id: string, mine: number, next: Omit<Kept, "at">): void => {
      if (pending.get(id) !== mine) return;
      pending.delete(id);
      if (live) setKept((before) => new Map(before).set(id, { ...next, at: performance.now() }));
    };
    const ask = (): void => {
      setNow(performance.now());
      for (const id of ids ? ids.split("\0") : []) {
        const link = registry.link(id);
        if (!link || registry.statusOf(id).transport !== "open" || pending.has(id)) continue;
        const mine = ++asked.current;
        pending.set(id, mine);
        link.request<RunningReport>("running.get", { scope: JSON.parse(key) as RunningScope }).then(
          (report) => settle(id, mine, { state: "ok", report }),
          (error: unknown) => settle(id, mine, { state: lacksMethod(error instanceof Error ? error.message : String(error)) ? "old" : "silent" }),
        );
      }
    };
    ask();
    const timer = window.setInterval(ask, RUNNING_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
      pending.clear();
    };
  }, [visible, ids, key, nudge]);
  // A new scope (another thread in the pane) starts with nothing: the last thread's things are never shown as this one's.
  useEffect(() => setKept(new Map()), [key]);
  const refresh = useCallback(() => setNudge((n) => n + 1), []);
  const reads = (ids ? ids.split("\0") : []).map((hostId): RunningRead => {
    const open = statuses.get(hostId)?.transport === "open";
    const read = kept.get(hostId);
    const state: RunningRead["state"] = !open ? "out" : !read ? "waiting" : read.state === "ok" && now - read.at > RUNNING_STALE_MS ? "silent" : read.state;
    return { hostId, state, ...(state === "ok" && read?.report ? { report: read.report } : {}) };
  });
  return { reads, refresh };
}

/** His Stop on one thing, asked of the computer it runs on; the scope is the place he pressed in. */
export function stopRunning(hostId: string, thing: string, scope: RunningScope): Promise<RunningStopAnswer> {
  const link = registry.link(hostId);
  if (!link) return Promise.resolve({ stopped: false, why: "Its computer is out of reach" });
  return link.request<RunningStopAnswer>("running.stop", { thing, scope });
}
