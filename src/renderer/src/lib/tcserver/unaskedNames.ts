/**
 * Threads read by their id that this window does not hold and that nothing asked a host for: an archived one mostly,
 * whose name some part of the screen then lacks. The guard (lib/threadReadsGuard.test.ts) finds such a part by its
 * code; this counts the ones it cannot see. Once an hour at most, over reloads too, and only when there is one:
 * `[renderer] unasked-names n=<ids> at=<where>*<ids>,…` in stalls.log. `where` is the read's place in the built code,
 * innermost first (`<file>:<line>:<column>`), and `off=` counts the hosts not heard from; no title, no thread's id and no path of the person's.
 */
const HOUR_MS = 3_600_000;
/** The first look waits this long after a miss: an ask leaves after the draw that needed it, and answers in its time. */
const SETTLE_MS = 60_000;
/** Ids one page looks at, and places one line names, at most. A stack taken costs 6 µs, so all of a page's 1.2 ms. */
const IDS_MAX = 200;
const PLACES_MAX = 3;
/** From the read out to the component: the hook and React's own frames lie between. */
const FRAMES = 8;
const LAST_KEY = "docket.unaskedNames";

export type UnaskedNamesPorts = {
  /** Whether the window holds the thread by now, or some host was asked for it. */
  settled(id: string): boolean;
  /** False while a host this window reaches has yet to list: its live threads would count as missing. */
  listed(): boolean;
  /** Hosts of this window that have not listed (off, asleep): a thread of theirs may be among the count. */
  off(): number;
  report(line: string): void;
  now?: () => number;
};

/** `at` lines of a stack as `<file>:<line>:<column>`, the file by its name alone. */
export function framesOf(stack: string | undefined): string {
  return [...(stack ?? "").matchAll(/([^/\\\s(?]+)(?:\?[^:\s]*)?:(\d+):(\d+)\)?$/gm)].slice(0, FRAMES).map(([, file, line, column]) => `${file}:${line}:${column}`).join("<") || "-";
}

const lastLine = (): number => {
  try {
    return Number(localStorage.getItem(LAST_KEY)) || 0;
  } catch {
    return 0;
  }
};

export class UnaskedNames {
  /** The stack is made into words only for those the line names (`stack` is read then): taking one is some µs. */
  private readonly missed = new Map<string, { stack?: string }>();
  private readonly seen = new Set<string>();
  private ports: UnaskedNamesPorts | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** A read of a thread this window has no entry for; each id is looked at once. `from` is left out of the stack. */
  note(id: string, from: (...args: never[]) => unknown): void {
    if (this.seen.has(id) || this.seen.size >= IDS_MAX) return;
    this.seen.add(id);
    const at: { stack?: string } = {};
    Error.captureStackTrace?.(at, from);
    this.missed.set(id, at);
    this.arm();
  }

  /** A host is asked for this one: no miss, whatever comes of it. */
  asked(id: string): void {
    this.missed.delete(id);
  }

  install(ports: UnaskedNamesPorts): () => void {
    this.ports = ports;
    if (this.missed.size) this.arm();
    return () => {
      this.ports = null;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    };
  }

  private arm(): void {
    if (this.timer || !this.ports) return;
    const now = (this.ports.now ?? Date.now)();
    this.timer = setTimeout(() => this.look(), Math.min(HOUR_MS, Math.max(SETTLE_MS, lastLine() + HOUR_MS - now)));
  }

  private look(): void {
    this.timer = null;
    const ports = this.ports;
    if (!ports) return;
    if (!ports.listed()) return this.arm();
    const places = new Map<string, number>();
    let n = 0;
    for (const [id, { stack }] of this.missed) {
      if (ports.settled(id)) continue;
      const place = framesOf(stack);
      places.set(place, (places.get(place) ?? 0) + 1);
      n += 1;
    }
    this.missed.clear();
    if (!n) return;
    try {
      localStorage.setItem(LAST_KEY, String((ports.now ?? Date.now)()));
    } catch {
      // No storage: an hour apart still, by this page's own clock.
    }
    const top = [...places].sort((a, b) => b[1] - a[1]).slice(0, PLACES_MAX);
    const off = ports.off();
    ports.report(`unasked-names n=${n}${off ? ` off=${off}` : ""} at=${top.map(([place, count]) => `${place}*${count}`).join(",")}`);
  }
}

export const unaskedNames = new UnaskedNames();
