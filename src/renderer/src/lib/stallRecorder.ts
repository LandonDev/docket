/**
 * Renderer half of the stall recorder. Two sources:
 *   - `longtask` PerformanceObserver entries at or over STALL_MS
 *   - a switch timer: every `tab-switch` / `page-switch` / `open-click`
 *     mark is measured to the next paint, and logged when it took STALL_MS
 * Each line carries the most recent switch mark (within SWITCH_WINDOW_MS)
 * and its target, the session/event pushes of the last second, the
 * requests still pending, the running thread count and the visibility
 * state, and goes to `<userData>/logs/stalls.log` through `stall.report`.
 * A long task's line ends `cause=push:<name>` or `cause=answer:<method>`, the
 * newest frame from a host whose handling overlapped the task (the frame ring,
 * connection/frameRing.ts), else `cause=none`.
 * At most LINES_PER_SECOND lines a second; nothing allocates per push.
 * A wake writes one line, `wake asleep=<s> box=<how>:<ms> far=…` (connection/wake.ts).
 * It also writes the first-paint histogram's line once an hour (firstPaint.ts), and the names nothing asked for
 * (tcserver/unaskedNames.ts), an hour apart at least.
 */
import { LIVE_STATUSES } from "@shared/session-lifecycle";
import { onPerfMark } from "./perfMarks";
import { registry } from "./connection";
import { frameRing } from "./connection/frameRing";
import { FIRST_PAINT_HIST_MS, firstPaintHistogram } from "./firstPaint";
import type { WorkspaceTab } from "./layout";
import { projectDraftsStore } from "./projectDrafts";
import { sessionStore } from "./tcserver/store";
import { unaskedNames } from "./tcserver/unaskedNames";
import { workspaceTabsStore } from "../stores/workspace";

export const STALL_MS = 150;
const SWITCH_WINDOW_MS = 5000;
const LINES_PER_SECOND = 10;
const SWITCH_MARKS = new Set(["tab-switch", "page-switch", "open-click"]);

export interface StallContext {
  /** Cumulative push counters; the recorder differences them per second. */
  pushes(): { session: number; event: number };
  pendingMethods(): string[];
  runningCount(): number;
  visibility(): string;
  /** The frame a task from `start` to `end` ran for (`push:<name>`, `answer:<method>`), if any. */
  frameAt(start: number, end: number): string | undefined;
  /** The thread in the focused pane of the tab in front, as `<id>:<type>`, for the pulse's words. */
  thread?(): string;
}

export interface StallRecorderOptions {
  report: (line: string) => void;
  ctx: StallContext;
  now?: () => number;
  /** Runs `fn` after the next paint (double rAF); a test passes its own. */
  afterPaint?: (fn: () => void) => void;
}

export interface StallRecorder {
  /** `startMs` is the entry's startTime; without it the task is taken to have just ended. */
  longtask(durationMs: number, startMs?: number): void;
  /** A switch began: measured to the next paint and remembered for later lines. */
  switched(name: string, target: string | undefined): void;
  /** Once a second: settles the push window and the line budget. */
  tick(): void;
  /** What the window says of itself with each pulse of main's window watch: the last switch however old, and a line's own context. */
  words(): string;
  dispose(): void;
}

const doubleRaf = (fn: () => void): void => {
  requestAnimationFrame(() => requestAnimationFrame(fn));
};

export function createStallRecorder(options: StallRecorderOptions): StallRecorder {
  const now = options.now ?? (() => performance.now());
  const afterPaint = options.afterPaint ?? doubleRaf;
  let lastSwitch: { name: string; target: string | undefined; at: number } | null = null;
  let budget = LINES_PER_SECOND;
  let seen = options.ctx.pushes();
  let lastSecond = { session: 0, event: 0 };
  let live = true;

  const write = (head: string, tail = ""): void => {
    if (!live || budget <= 0) return;
    budget -= 1;
    const cur = options.ctx.pushes();
    const pushes = {
      session: cur.session - seen.session + lastSecond.session,
      event: cur.event - seen.event + lastSecond.event,
    };
    const at = now();
    const sw =
      lastSwitch && at - lastSwitch.at <= SWITCH_WINDOW_MS
        ? `${lastSwitch.name}:${lastSwitch.target ?? "-"}@${Math.round(at - lastSwitch.at)}ms`
        : "-";
    const pending = options.ctx.pendingMethods().slice(0, 12).join(",") || "-";
    options.report(
      `${head} switch=${sw} pushes=session:${pushes.session},event:${pushes.event} pending=${pending} running=${options.ctx.runningCount()} visibility=${options.ctx.visibility()}${tail}`,
    );
  };

  return {
    longtask(durationMs, startMs) {
      if (durationMs < STALL_MS) return;
      const start = startMs ?? now() - durationMs;
      write(`longtask ${Math.round(durationMs)}ms`, ` cause=${options.ctx.frameAt(start, start + durationMs) ?? "none"}`);
    },
    switched(name, target) {
      const at = now();
      lastSwitch = { name, target, at };
      afterPaint(() => {
        const ms = now() - at;
        if (ms >= STALL_MS) write(`switch ${name}:${target ?? "-"} ${Math.round(ms)}ms`);
      });
    },
    tick() {
      const cur = options.ctx.pushes();
      lastSecond = { session: cur.session - seen.session, event: cur.event - seen.event };
      seen = cur;
      budget = LINES_PER_SECOND;
    },
    words() {
      const at = now();
      const sw = lastSwitch ? `${lastSwitch.name}:${lastSwitch.target ?? "-"}@${Math.round((at - lastSwitch.at) / 1000)}s` : "-";
      const pending = options.ctx.pendingMethods().slice(0, 12).join(",") || "-";
      return `front=${sw} thread=${options.ctx.thread?.() ?? "-"} pending=${pending} running=${options.ctx.runningCount()} visibility=${options.ctx.visibility()}`;
    },
    dispose() {
      live = false;
    },
  };
}

/** The live context: store counters, the socket's pending map, the metas. */
export function liveStallContext(): StallContext {
  let running: number | null = null;
  sessionStore.onMetaChange(() => {
    running = null;
  });
  return {
    pushes: () => sessionStore.pushCounts(),
    pendingMethods: () => registry.links().flatMap((link) => link.pendingMethods()),
    runningCount: () => {
      if (running == null) {
        running = 0;
        for (const meta of sessionStore.metas()) if (LIVE_STATUSES.has(meta.status)) running += 1;
      }
      return running;
    },
    visibility: () => (typeof document === "undefined" ? "-" : document.visibilityState),
    frameAt: (start, end) => frameRing.overlapping(start, end),
    thread: () => {
      const { tabs, activeTabId } = workspaceTabsStore.getState();
      const id = tabs.find((tab) => tab.id === activeTabId)?.focusedId;
      if (!id) return "-";
      const meta = sessionStore.metaOf(id);
      return `${id}:${meta ? (meta.isMaster ? "master" : (meta.threadType ?? "chat")) : "draft"}`;
    },
  };
}

/** A new chat not sent yet is no thread anywhere. One whose first send was cut may be: that one a host is asked for. */
const unsentDraft = (id: string): boolean => Object.values(projectDraftsStore.getState().records).some((record) => record.id === id && !record.sending);

/** Once per window: the longtask observer, the switch timer, the first-paint histogram's hour and the reporter. */
export function installStallRecorder(): () => void {
  const report = (line: string): void => void registry.primary().request("stall.report", { line }).catch(() => {});
  const recorder = createStallRecorder({ ctx: liveStallContext(), report });
  const offMark = onPerfMark((name, id) => {
    if (SWITCH_MARKS.has(name)) recorder.switched(name, id);
  });
  // Main's window watch asks this with each pulse (src/main/windowRescue.ts): a page that then stops answering has said where it was.
  if (typeof window !== "undefined") window.api?.win?.pulseWords?.(() => recorder.words());
  // How each link came through a wake (connection/wake.ts), told over this machine's own link.
  const offWake = registry.onWakeLine(report);
  // A pane of files or terminals sits among a tab's chats under an id of its own, no thread's; one closed since too.
  const filePanes = new Set<string>();
  const keepPanes = (tabs: readonly WorkspaceTab[]): void => {
    for (const tab of tabs) for (const pane of [...tab.editorPanes, ...(tab.terminalPanes ?? [])]) filePanes.add(pane.id);
  };
  keepPanes(workspaceTabsStore.getState().tabs);
  const offPanes = workspaceTabsStore.subscribe((s) => s.tabs, keepPanes);
  const offUnasked = unaskedNames.install({ settled: (id) => sessionStore.heldOrAskedFor(id) || filePanes.has(id) || unsentDraft(id), listed: () => !sessionStore.unlisted().reached, off: () => sessionStore.unlisted().off, report });
  const timer = setInterval(() => recorder.tick(), 1000);
  const hourly = setInterval(() => {
    const line = firstPaintHistogram.flush();
    if (line) report(line);
  }, FIRST_PAINT_HIST_MS);
  let observer: PerformanceObserver | null = null;
  if (typeof PerformanceObserver === "function") {
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) recorder.longtask(entry.duration, entry.startTime);
      });
      observer.observe({ type: "longtask", buffered: false });
    } catch {
      observer = null;
    }
  }
  return () => {
    offMark();
    offWake();
    offUnasked();
    offPanes();
    clearInterval(timer);
    clearInterval(hourly);
    observer?.disconnect();
    recorder.dispose();
  };
}
