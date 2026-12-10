import { describe, expect, it } from "vitest";
import { allowedFor, policyRow, type PolicyComputer } from "@shared/syncPolicy";
import type { SyncStatus } from "@shared/syncStatus";
import { SYNC_COLUMNS, cellChoice, cellMark, cellWords, columnApplies, findComputers, maySyncNow, namesWords, syncCell, syncRowWords } from "./syncView";

/** The Sync view's rules (docs/DESIGN.md "Computers", "Sync"): what a cell holds, says and offers. */

const col = (id: string) => SYNC_COLUMNS.find((c) => c.id === id)!;
const rec = (over: Partial<SyncStatus> = {}): SyncStatus => ({ kind: "memory", host: "m", state: "in-step", at: 1_000, tried: null, pending: null, detail: null, ...over });
const up = (records: SyncStatus[]) => ({ records, link: "up" as const });
const policy = (kind: PolicyComputer["kind"], stored = {}): PolicyComputer => ({ environmentId: "m", kind, row: policyRow(kind, stored), allowed: allowedFor(kind) });
const ago = () => "2m ago";

describe("the columns", () => {
  it("are the plan's nine, in its order", () => {
    expect(SYNC_COLUMNS.map((c) => c.label)).toEqual(["Accounts", "Skills", "Add-ons", "Rules", "Agent settings", "Memory", "Projects", "Checkouts", "Looks"]);
  });

  it("leave a cell empty where its kind of state never reaches that kind of computer", () => {
    expect(columnApplies(col("harness"), "given")).toBe(false);
    expect(columnApplies(col("memory"), "managed")).toBe(false);
    expect(columnApplies(col("skills"), "managed")).toBe(false);
    expect(columnApplies(col("accounts"), "managed")).toBe(false);
    expect(columnApplies(col("checkouts"), "given")).toBe(false);
    expect(columnApplies(col("looks"), "managed")).toBe(true);
    expect(columnApplies(col("skills"), "given")).toBe(true);
    expect(columnApplies(col("memory"), "own")).toBe(true);
  });
});

describe("a cell", () => {
  it("shows the worst of its records that is on, and off only when every one is", () => {
    const projects = col("projects");
    expect(syncCell(projects, up([rec({ kind: "projects" }), rec({ kind: "links", state: "behind" })]), "own").state).toBe("behind");
    expect(syncCell(projects, up([rec({ kind: "projects", state: "off" }), rec({ kind: "links" })]), "own").state).toBe("in-step");
    expect(syncCell(projects, up([rec({ kind: "projects", state: "off" })]), "own").state).toBe("off");
    expect(syncCell(projects, up([]), "own")).toEqual({ applies: true, state: null, record: null });
  });

  it("is not drawn where it does not apply, whatever was reported", () => {
    expect(syncCell(col("harness"), up([rec({ kind: "harness" })]), "given").applies).toBe(false);
  });

  it("shows what a computer of no known kind reports, and nothing it does not", () => {
    expect(syncCell(col("skills"), up([rec({ kind: "skills" })]), null).applies).toBe(true);
    expect(syncCell(col("memory"), up([rec({ kind: "skills" })]), null).applies).toBe(false);
  });

  it("reads Looks from its option and the link: themes go at once while the link is up", () => {
    expect(syncCell(col("looks"), up([]), "own", "edit").state).toBe("in-step");
    expect(syncCell(col("looks"), { records: [], link: "down" }, "own", "follow").state).toBe("offline");
    expect(syncCell(col("looks"), up([]), "own", "off").state).toBe("off");
  });

  it("draws one glyph of the status vocabulary, the dash for off, nothing unreported, and needs him while files wait", () => {
    expect(cellMark("in-step")).toBe("done");
    expect(cellMark("syncing")).toBe("working");
    expect(cellMark("conflict")).toBe("waiting");
    expect(cellMark("failed")).toBe("failed");
    expect(cellMark("not-allowed")).toBe("failed");
    expect(cellMark("off")).toBe("off");
    expect(cellMark(null)).toBeNull();
    expect(cellMark("in-step", true)).toBe("waiting");
  });

  it("says itself in words for its tip, its name and its menu", () => {
    const memory = col("memory");
    expect(cellWords(memory, syncCell(memory, up([rec({ state: "behind", pending: 3 })]), "own"), ago)).toBe("Agents' memory, 3 behind, last synced 2m ago");
    expect(cellWords(memory, syncCell(memory, up([rec({ state: "conflict", pending: 2 })]), "own"), ago)).toBe("Agents' memory, 2 conflict copies, last synced 2m ago");
    expect(cellWords(memory, syncCell(memory, up([rec({ state: "off" })]), "own"), ago)).toBe("Agents' memory, off");
    expect(cellWords(col("harness"), syncCell(col("harness"), up([rec({ kind: "harness" })]), "giver"), ago, { files: 3, from: "Mac mini" })).toBe(
      "Agent settings, 3 files from Mac mini waiting for you",
    );
  });
});

describe("a cell's choice", () => {
  it("offers only the values its kind of computer may hold, the held one picked", () => {
    const memory = col("memory");
    const cell = syncCell(memory, up([rec()]), "own");
    expect(cellChoice(memory, cell, policy("own"), "giver")).toEqual({ heading: "Agents' memory", value: "edit", values: ["off", "edit"] });
    expect(cellChoice(col("skills"), cell, policy("given"), "giver")).toEqual({ heading: "Skills, add-ons, rules and project settings", value: "follow", values: ["off", "follow"] });
  });

  it("reads off where the leg's own switch keeps it off", () => {
    const harness = col("harness");
    expect(cellChoice(harness, syncCell(harness, up([rec({ kind: "harness", state: "off" })]), "own"), policy("own"), "giver")?.value).toBe("off");
  });

  it("offers none to a window that may not set the row, for a fixed value, or for a pick", () => {
    const skills = col("skills");
    const cell = syncCell(skills, up([rec({ kind: "skills" })]), "given");
    expect(cellChoice(skills, cell, policy("given"), "own")).toBeNull();
    expect(cellChoice(skills, cell, policy("given"), "admin")).toBeNull();
    expect(cellChoice(skills, cell, policy("managed"), "giver")).toBeNull();
    expect(cellChoice(col("accounts"), cell, policy("own"), "giver")).toBeNull();
    expect(cellChoice(skills, cell, undefined, "giver")).toBeNull();
    expect(cellChoice(skills, syncCell(skills, up([rec({ kind: "skills" })]), "own"), policy("own"), "own")).not.toBeNull();
  });

  it("lets Sync now ask what mayAct allows, leaving an unknown kind to the box", () => {
    expect(maySyncNow("giver", "managed")).toBe(false);
    expect(maySyncNow("own", "given")).toBe(false);
    expect(maySyncNow("giver", "given")).toBe(true);
    expect(maySyncNow(null, "own")).toBe(true);
  });
});

describe("words", () => {
  it("say a computer's sync as one line: the worst leads, a failure is the red line by its kind", () => {
    expect(syncRowWords([rec({ kind: "harness" }), rec({ kind: "skills" })], ago)).toEqual({ words: "In step, synced 2m ago", error: null });
    expect(syncRowWords([rec({ kind: "harness", state: "off" })], ago).words).toBe("Nothing syncs");
    expect(syncRowWords([rec({ kind: "harness", state: "behind" }), rec({ kind: "skills", state: "behind" })], ago).words).toBe("Agent settings and skills behind");
    expect(syncRowWords([rec({ state: "conflict", pending: 1 })], ago).words).toBe("1 note differs. Both copies are kept.");
    expect(syncRowWords([rec({ state: "failed", detail: "ENOSPC" }), rec({ kind: "skills" })], ago)).toEqual({ words: "In step, synced 2m ago", error: "Agents' memory: ENOSPC" });
    expect(syncRowWords([rec({ kind: "harness", state: "not-allowed" })], ago)).toEqual({ words: null, error: "Agent settings: the box does not allow it" });
  });

  it("join names as a sentence does, and find computers by every typed word", () => {
    expect(namesWords(["the box", "PURDUE-LT", "MacBook Air"])).toBe("the box, PURDUE-LT and MacBook Air");
    const all = [{ name: "Mac mini" }, { name: "MacBook Pro" }, { name: "Gaming PC" }];
    expect(findComputers(all, "mac PRO")).toEqual([{ name: "MacBook Pro" }]);
    expect(findComputers(all, "  ")).toEqual(all);
  });
});
