import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One way to say a time he reads: `clockTime` (lib/duration.ts) or `clockWords` and its kin (shared/etaWords.ts),
 * 12-hour in the zone of the device he reads on, from an instant. A time made by hand (`toLocaleTimeString`, a
 * 24-hour cycle, an hour format that leaves the cycle to the locale, hours and minutes glued together) once printed
 * "Gate running since 14:02" from the host in the box's zone; this fails the next, on the host too.
 */
const SRC = resolve(__dirname, "../../..");
const ROOTS = ["renderer/src", "shared", "main/server"];

/** Hand-made times that are no words for him: a field's value, a sum, the parts a formatter takes apart. */
const ALLOWED: Record<string, string> = {
  "renderer/src/work/agenda/newEvent.ts": "the time field's 24-hour value, not words",
  "renderer/src/work/mail/chat/AddRow.tsx": "the time field's 24-hour value, not words",
  "renderer/src/work/clashes/model.ts": "the time field's 24-hour value, not words",
  "renderer/src/components/ui/time-field.tsx": "compares a typed value; the words are clockTime's",
  "shared/etaWords.ts": "the wall clock's parts, which clockWords words",
  "shared/contract-relay.ts": "a wall clock's parts for a schedule",
  "shared/work/meet.ts": "a wall clock's parts for a schedule",
  "shared/work/review.ts": "a wall clock's parts for the week",
  "shared/work/clock.ts": "a sheet's 24-hour cell value",
  "main/server/work/clock.ts": "a wall clock's parts in his zone",
  "main/server/work/clashes/zone.ts": "a wall clock's parts for a clash",
  "main/server/undoCopies.ts": "a folder's name, which has to sort by time",
};

const HAND_MADE: RegExp[] = [/toLocaleTimeString\(/, /hour12:\s*false/, /hourCycle:\s*['"]h2[34]['"]/, /['"]HH:mm['"]/, /getHours\(\).*getMinutes\(\)/];
/** An hour a formatter words: its options say `hour12: true`, or the locale's own cycle (24-hour on many) decides. */
const HOUR = /hour:\s*['"](numeric|2-digit)['"]/;

function handMadeTimes(text: string): number[] {
  const lines = text.split("\n").flatMap((line, i) => (HAND_MADE.some((re) => re.test(line)) ? [i + 1] : []));
  // An options object as a whole, over as many lines as it takes; one taken apart by formatToParts words nothing.
  const objects = [...text.matchAll(/\{[^{}]*\}/g)].flatMap((m) => {
    if (!HOUR.test(m[0]) || /hour12:\s*true/.test(m[0]) || /^[^;]{0,80}formatToParts/.test(text.slice(m.index + m[0].length))) return [];
    return [text.slice(0, m.index + m[0].search(HOUR)).split("\n").length];
  });
  return [...new Set([...lines, ...objects])].sort((a, b) => a - b);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.(test|fixtures|preview|d)\.tsx?$/.test(name) && !/\.preview\.fixtures\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the clock guard", () => {
  it("catches each way of making a time by hand", () => {
    for (const line of [
      'new Date(at).toLocaleTimeString([], { hour: "numeric" })',
      "new Intl.DateTimeFormat('en-US', { hour12: false })",
      "format({ hour: 'numeric', hourCycle: 'h23' })",
      "format(at, 'HH:mm')",
      "`${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`",
      'new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })',
    ]) expect(handMadeTimes(line)).toEqual([1]);
    expect(handMadeTimes('new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true })')).toEqual([]);
    // One object over several lines is read whole.
    expect(handMadeTimes('new Intl.DateTimeFormat(undefined, {\n  hour: "numeric",\n  minute: "2-digit",\n  hour12: true,\n})')).toEqual([]);
    expect(handMadeTimes('new Intl.DateTimeFormat(undefined, {\n  hour: "numeric",\n  minute: "2-digit",\n})')).toEqual([2]);
    expect(handMadeTimes("f({ hour: 'numeric', minute: 'numeric' }).formatToParts(at)")).toEqual([]);
    expect(handMadeTimes("clockTime(at)")).toEqual([]);
    expect(handMadeTimes("sinceWords(since, now)")).toEqual([]);
  });

  it("says every time he reads through the app's clock words", () => {
    const hits = ROOTS.flatMap((root) => files(join(SRC, root)))
      .filter((path) => !(relative(SRC, path) in ALLOWED))
      .flatMap((path) => handMadeTimes(readFileSync(path, "utf8")).map((line) => `${relative(SRC, path)}:${line}`));
    expect(hits).toEqual([]);
  });

  it("keeps its list of exceptions true: each still makes a time by hand", () => {
    const stale = Object.keys(ALLOWED).filter((path) => handMadeTimes(readFileSync(join(SRC, path), "utf8")).length === 0);
    expect(stale).toEqual([]);
  });
});
