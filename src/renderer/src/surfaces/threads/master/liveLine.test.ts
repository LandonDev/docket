import { describe, expect, it } from "vitest";
import { clockTime } from "../../../lib/duration";
import { liveLine, livesOn, plainLive, type LiveMeta } from "./liveLine";

const NOW = new Date(2026, 11, 20, 15, 0).getTime();
const meta = (over: Partial<LiveMeta>): LiveMeta => ({ status: "running", updatedAt: NOW - 60_000, ...over });

describe("liveLine: what the master is doing, from the host's record", () => {
  it("says what it runs or waits on in the host's own words", () => {
    expect(liveLine(meta({ busyWith: { line: "Running the whole suite" } }), NOW)).toBe("Running the whole suite");
    expect(liveLine(meta({ status: "watching", busyWith: { line: "Waiting on 3 of 7 threads" } }), NOW)).toBe("Waiting on 3 of 7 threads");
    expect(liveLine(meta({ activity: "Waiting on Phone fix", statusDetail: "Waiting on Phone fix" }), NOW)).toBe("Waiting on Phone fix");
    expect(liveLine(meta({ activity: "Landing the branch" }), NOW)).toBe("Landing the branch");
  });

  it("says thinking while the model works with nothing finer known", () => {
    expect(liveLine(meta({ activity: "Thinking" }), NOW)).toBe("Thinking");
    expect(liveLine(meta({}), NOW)).toBe("Thinking");
    expect(liveLine(meta({ status: "watching" }), NOW)).toBe("Watching its threads");
  });

  it("says a report as a report and any other file as a file", () => {
    expect(liveLine(meta({ activity: "Reading r8-master-status-handoff.md" }), NOW)).toBe("Reading a report");
    expect(liveLine(meta({ activity: "Reading Rail.tsx" }), NOW)).toBe("Reading a file");
    expect(liveLine(meta({ activity: "Editing notes.md" }), NOW)).toBe("Editing a file");
    // Only a markdown hand-off, report or findings file is a report: code named for reviews or reports is a file.
    expect(liveLine(meta({ activity: "Reading review.ts" }), NOW)).toBe("Reading a file");
    expect(liveLine(meta({ activity: "Reading reportCard.tsx" }), NOW)).toBe("Reading a file");
    expect(liveLine(meta({ activity: "Reading findings.md" }), NOW)).toBe("Reading a report");
  });

  it("keeps room for a line only while the master is in a live state", () => {
    for (const status of ["running", "starting", "watching", "waiting", "paused", "idle", "done"] as const) expect(livesOn(status)).toBe(true);
    for (const status of ["stopped", "queued", "error"] as const) expect(livesOn(status)).toBe(false);
  });

  it("never says a path, a command or an id", () => {
    expect(plainLive("Running bun")).toBe("Running a command");
    expect(plainLive("Running ./scripts/gate.sh --tier commit")).toBe("Running a command");
    expect(plainLive("Waiting on 0768eea4-41c1-4e8c")).toBe("Waiting on a thread");
    expect(plainLive("Waiting on tnK3rwXQbx42")).toBe("Waiting on a thread");
    expect(plainLive("Checking ~/Library/Logs")).toBe("Working");
    expect(plainLive("Searching src/main")).toBe("Searching");
  });

  it("keeps plain words with a count or a name as they are", () => {
    expect(plainLive("Waiting on Review the payment flow and 1 more")).toBe("Waiting on Review the payment flow and 1 more");
    expect(plainLive("Running the commit-tier gate, then your message")).toBe("Running the commit-tier gate, then your message");
  });

  it("says since when it has been idle, by its clock today and by its day before", () => {
    const at = NOW - 20 * 60_000;
    expect(liveLine(meta({ status: "idle", lastEventAt: at }), NOW)).toBe(`Idle since ${clockTime(at)}`);
    expect(liveLine(meta({ status: "idle", lastEventAt: null, updatedAt: at }), NOW)).toBe(`Idle since ${clockTime(at)}`);
    expect(liveLine(meta({ status: "idle", lastEventAt: NOW - 24 * 3_600_000 }), NOW)).toBe("Idle since yesterday");
  });

  it("says a wait on him and a pause, and nothing for a state the board says itself", () => {
    expect(liveLine(meta({ status: "waiting" }), NOW)).toBe("Waiting for your answer");
    expect(liveLine(meta({ status: "paused" }), NOW)).toBe("Paused");
    expect(liveLine(meta({ status: "queued" }), NOW)).toBeNull();
    expect(liveLine(meta({ status: "stopped" }), NOW)).toBeNull();
    expect(liveLine(meta({ status: "error" }), NOW)).toBeNull();
  });

  it("stays away while the status already says it, whatever its case, small words and stops", () => {
    expect(liveLine(meta({ busyWith: { line: "Running the whole suite" } }), NOW, "Running the whole suite.")).toBeNull();
    expect(liveLine(meta({ busyWith: { line: "Running the whole suite" } }), NOW, "The phone fix is in; running the whole suite on it.")).toBeNull();
    expect(liveLine(meta({ activity: "Waiting on Phone fix" }), NOW, "Waiting on the phone fix; the slow first load is next.")).toBeNull();
    expect(liveLine(meta({ activity: "Waiting on Phone fix" }), NOW, "Sign-in works on the phone; left: the slow first load.")).toBe("Waiting on Phone fix");
    expect(liveLine(meta({ busyWith: { line: "Running the whole suite" } }), NOW, "")).toBe("Running the whole suite");
  });
});
