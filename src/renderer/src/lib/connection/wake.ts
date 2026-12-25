import type { WokeAs } from "./supervisor";

/**
 * When this machine woke, and how its links came through it.
 *
 * The desktop's main process says it (powerMonitor `resume` and `unlock-screen`, src/main/wakeNotice.ts). The page at
 * /ui has nobody to ask, so each window also watches the two clocks: a sleep moves the wall time and stops the
 * timers and `performance.now()` with it, so a wall that ran ahead of them by WAKE_GAP_MS was a sleep, which a page
 * held up or slowed down in the background never looks like. Where both clocks run on through a sleep (Windows), a
 * timer this late in a visible window (WAKE_LATE_MS) says it. A sleep is told once, by whichever sees it first.
 */
export const WAKE_LOOK_MS = 5_000;
export const WAKE_GAP_MS = 5_000;
export const WAKE_LATE_MS = 30_000;
/** A `resume` this soon after a wake already told is that same wake. */
export const WAKE_SAME_MS = 5_000;

export type WakeNotice = "resume" | "unlock";
/** `sleptMs` null: no sleep was seen (an unlock), or its length is not known. */
export type Wake = { slept: boolean; sleptMs: number | null };

export type WakeWatchOptions = {
  onWake: (wake: Wake) => void;
  visible: () => boolean;
  /** The wall clock, and one that stops with the machine. */
  wall?: () => number;
  awake?: () => number;
};

export class WakeWatch {
  private readonly wall: () => number;
  private readonly awake: () => number;
  private wallAt: number;
  private awakeAt: number;
  private seen = false;
  private toldAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: WakeWatchOptions) {
    this.wall = options.wall ?? (() => Date.now());
    this.awake = options.awake ?? (() => performance.now());
    this.wallAt = this.wall();
    this.awakeAt = this.awake();
    this.seen = options.visible();
  }

  /** The clocks read again: on the watch's own timer (`due`), and at any sign that a person is back. */
  look(due = false): boolean {
    const wall = this.wall() - this.wallAt;
    const awake = this.awake() - this.awakeAt;
    const late = due && this.seen && this.options.visible() ? awake - WAKE_LOOK_MS : 0;
    this.wallAt += wall;
    this.awakeAt += awake;
    this.seen = this.options.visible();
    const sleptMs = wall - awake >= WAKE_GAP_MS ? wall - awake : late >= WAKE_LATE_MS ? late : 0;
    if (sleptMs <= 0) return false;
    this.tell({ slept: true, sleptMs });
    return true;
  }

  /** The machine's own word. */
  notice(notice: WakeNotice): void {
    if (this.look()) return;
    if (notice === "unlock") this.tell({ slept: false, sleptMs: null });
    else if (this.wall() - this.toldAt >= WAKE_SAME_MS) this.tell({ slept: true, sleptMs: null });
  }

  private tell(wake: Wake): void {
    if (wake.slept) this.toldAt = this.wall();
    this.options.onWake(wake);
  }
}

export type WokeLink = { kind: "box" | "far"; as: WokeAs | "none"; ms: number | null };

/** `wake asleep=3600s box=redialled:1480 far=alive:210,redialled:1650`: kinds, ends and ms, never a name or an id. */
export function wakeLine(wake: Wake, links: readonly WokeLink[]): string {
  const of = (kind: WokeLink["kind"]): string =>
    links.filter((l) => l.kind === kind).map((l) => (l.ms === null ? l.as : `${l.as}:${Math.round(l.ms)}`)).join(",") || "-";
  const asleep = !wake.slept ? "no" : wake.sleptMs === null ? "?" : `${Math.round(wake.sleptMs / 1000)}s`;
  return `wake asleep=${asleep} box=${of("box")} far=${of("far")}`;
}
