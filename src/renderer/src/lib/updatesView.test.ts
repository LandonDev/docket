import { describe, expect, it } from "vitest";
import type { DoctorReport } from "@shared/contract";
import type { HostState } from "@shared/hostState";
import { appCell, appColumns, docketCell, heldWords, pausesWords, planComputer, wantedCell } from "./updatesView";

const row = (version: string, update?: Partial<NonNullable<DoctorReport["update"]>>): DoctorReport => ({
  found: true,
  version,
  ...(update ? { update: { installer: "npm", behind: false, canUpdate: true, ...update } } : {}),
});

describe("appColumns", () => {
  it("has a column for each app some computer has, in the table's order", () => {
    expect(appColumns([{ codex: row("1"), claude: row("2") }, undefined, { antigravity: { found: false } }])).toEqual(["claude", "codex"]);
  });
});

describe("cells", () => {
  it("says the version, the newer one, and a manual install's command", () => {
    expect(appCell(row("0.40.1", { behind: true, newest: "0.41.0" }))).toEqual({ is: "version", version: "0.40.1", newer: "0.41.0" });
    expect(appCell(row("0.40.1", { behind: true, newest: "0.41.0", canUpdate: false, command: "brew upgrade codex", why: "Installed by Homebrew there" }))).toEqual({
      is: "version",
      version: "0.40.1",
      newer: "0.41.0",
      command: "brew upgrade codex",
      why: "Installed by Homebrew there",
    });
    expect(appCell({ found: false })).toEqual({ is: "missing" });
    expect(appCell(undefined)).toEqual({ is: "unknown" });
  });

  it("gives Docket the release on its way, and the box master's version while behind", () => {
    const docket = { at: 0, version: "1.0.512", sha: "", update: { phase: "waiting" as const, version: "1.0.515" } };
    expect(docketCell({ docket }, null)).toEqual({ is: "version", version: "1.0.512", newer: "1.0.515" });
    expect(docketCell({ docket: { ...docket, update: { phase: "failed", version: "1.0.515" } } }, null)).toEqual({ is: "version", version: "1.0.512" });
    expect(docketCell({ docket: { at: 0, version: "1.0.510", sha: "" } }, { behind: 2, master: "1.0.512" })).toEqual({ is: "version", version: "1.0.510", newer: "1.0.512" });
    expect(docketCell({}, null)).toEqual({ is: "unknown" });
  });

  it("spins while its want is open, and says where it stands", () => {
    const cell = { is: "version" as const, version: "1.0.512" };
    const want = { id: "w", asker: { caller: "giver" as const, env: null }, at: 0, docket: { when: "idle" as const }, apps: ["codex" as const] };
    expect(wantedCell(cell, "docket", want, true)).toEqual({ is: "updating", version: "1.0.512", words: "Installs when it is idle" });
    expect(wantedCell(cell, "docket", { ...want, gated: true }, true)).toMatchObject({ words: "Waits for the computers before it" });
    expect(wantedCell(cell, "codex", want, true)).toMatchObject({ words: "Updating Codex" });
    expect(wantedCell(cell, "codex", want, false)).toMatchObject({ words: "Updates when it is back" });
    expect(wantedCell(cell, "claude", want, true)).toBe(cell);
  });
});

describe("heldWords", () => {
  it("says a held version on every computer but the one it failed on", () => {
    const holds = [{ item: "docket" as const, version: "1.0.515", failedOn: "mini", at: 0 }];
    const names = (id: string) => (id === "mini" ? "Mac mini" : id);
    expect(heldWords(holds, "pc", names)).toBe("Held: 1.0.515 failed on Mac mini");
    expect(heldWords(holds, "mini", names)).toBeNull();
  });
});

describe("pausesWords", () => {
  it("counts the threads that pause and where", () => {
    expect(pausesWords([{ name: "Mac mini", pauses: 3 }, { name: "Gaming PC", pauses: 1 }, { name: "box", pauses: 0 }])).toBe("3 running threads pause on Mac mini and 1 on Gaming PC, then resume.");
    expect(pausesWords([{ name: "Mac mini", pauses: 1 }])).toBe("1 running thread pauses on Mac mini, then resumes.");
    expect(pausesWords([{ name: "Mac mini", pauses: 0 }])).toBeNull();
  });
});

describe("planComputer", () => {
  it("reads a Mac's updater from its facts and its apps from its Doctor rows", () => {
    const state: Pick<HostState, "own" | "link" | "docket" | "threads"> = {
      own: false,
      link: { is: "online" },
      docket: { at: 0, version: "1.0.512", sha: "", whenIdle: true, update: { phase: "waiting", version: "1.0.515" } },
      threads: { at: 0, running: 2, waiting: 0, cap: 8, free: 8 },
    };
    const c = planComputer({ id: "mini", name: "Mac mini", kind: "own", state, behind: null, master: null, rows: { codex: row("0.40.1", { behind: true, newest: "0.41.0" }), muse: { found: false } } });
    expect(c).toMatchObject({ online: true, here: false, running: 2, docket: { version: "1.0.512", newer: "1.0.515", canUpdate: true } });
    expect(c.apps).toEqual([{ id: "codex", name: "Codex", version: "0.40.1", newest: "0.41.0", behind: true, canUpdate: true }]);
    expect(planComputer({ id: "box", name: "The box", kind: "box", state: { ...state, docket: { at: 0, version: "1.0.510", sha: "" } }, behind: 2, master: "1.0.512", rows: {} }).docket).toEqual({ version: "1.0.510", newer: "1.0.512", canUpdate: true, behind: 2 });
    // A worker keeps its kind and is brought to master like the box.
    expect(planComputer({ id: "w1", name: "cosmic-worker-1", kind: "own", state: { ...state, docket: { at: 0, version: "1.0.510", sha: "", deploys: true } }, behind: 2, master: "1.0.512", rows: {} }).docket).toEqual({ version: "1.0.510", newer: "1.0.512", canUpdate: true, behind: 2 });
    // A dev build carries no updater setting: it cannot update itself.
    expect(planComputer({ id: "x", name: "x", kind: "own", state: { ...state, docket: { at: 0, version: "1", sha: "" } }, behind: null, master: null, rows: undefined })).toMatchObject({ docket: { canUpdate: false }, apps: null });
  });
});
