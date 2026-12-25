import { describe, expect, it } from "vitest";
import { newTerminalFile } from "./layout";
import {
  addTerminalToDock,
  clampDockSize,
  closeTerminalInDock,
  createProjectTerminal,
  findProjectTerminal,
  mapProjectTerminal,
  nextDockTerminalTitle,
  patchProjectTerminals,
  projectTerminalFileIds,
  selectDockTerminal,
  shownDock,
  withDockOpen,
} from "./projectTerminal";

describe("addTerminalToDock", () => {
  it("appends a tab, focuses it, and reveals a hidden dock", () => {
    const first = newTerminalFile("/tmp/a", "a");
    const second = newTerminalFile("/tmp/a", "a 2");
    const dock = withDockOpen(createProjectTerminal("/tmp/a", first), false);
    const next = addTerminalToDock(dock, second);
    expect(next.open).toBe(true);
    expect(next.pane.files.map((file) => file.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(next.pane.activeFileId).toBe(second.id);
    expect(nextDockTerminalTitle(next, "/tmp/a")).toBe("a 3");
  });
});

describe("closeTerminalInDock", () => {
  it("drops the dock when the last terminal closes", () => {
    const file = newTerminalFile("/tmp/a");
    const dock = createProjectTerminal("/tmp/a", file);
    expect(closeTerminalInDock(dock, file.id)).toBeNull();
  });

  it("focuses a neighbor after closing one of several terminals", () => {
    const first = newTerminalFile("/tmp/a", "one");
    const second = newTerminalFile("/tmp/a", "two");
    const dock = addTerminalToDock(
      createProjectTerminal("/tmp/a", first),
      second,
    );
    const next = closeTerminalInDock(dock, second.id);
    expect(next?.pane.files.map((file) => file.id)).toEqual([first.id]);
    expect(next?.pane.activeFileId).toBe(first.id);
  });
});

describe("mapProjectTerminal", () => {
  it("updates only the matching project and can remove it", () => {
    const alpha = createProjectTerminal("/tmp/a", newTerminalFile("/tmp/a"));
    const beta = createProjectTerminal("/tmp/b", newTerminalFile("/tmp/b"));
    const docks = [alpha, beta];
    expect(findProjectTerminal(docks, "/tmp/a/")?.pane.id).toBe(alpha.pane.id);

    const hidden = mapProjectTerminal(docks, "/tmp/a", (dock) =>
      withDockOpen(dock, false),
    );
    expect(hidden[0]?.open).toBe(false);
    expect(hidden[1]?.open).toBe(true);

    expect(
      mapProjectTerminal(docks, "/tmp/a", () => null).map(
        (dock) => dock.projectPath,
      ),
    ).toEqual(["/tmp/b"]);
  });
});

describe("patchProjectTerminals", () => {
  it("renames a terminal by id without touching other docks", () => {
    const file = newTerminalFile("/tmp/a", "zsh");
    const other = newTerminalFile("/tmp/b", "other");
    const docks = [
      createProjectTerminal("/tmp/a", file),
      createProjectTerminal("/tmp/b", other),
    ];
    const next = patchProjectTerminals(docks, file.id, {
      title: "npm",
      cwd: "/tmp/a/app",
    });
    expect(next[0]?.pane.files[0]).toMatchObject({
      path: "npm",
      cwd: "/tmp/a/app",
    });
    expect(next[1]?.pane.files[0]?.path).toBe("other");
    expect(selectDockTerminal(next[0]!, other.id)).toBe(next[0]);
  });

  it("records a foreground process without renaming other docks", () => {
    const file = newTerminalFile("/tmp/a", "zsh");
    const docks = [createProjectTerminal("/tmp/a", file)];
    const next = patchProjectTerminals(docks, file.id, {
      title: "vite",
      foreground: "vite",
    });
    expect(next[0]?.pane.files[0]).toMatchObject({
      path: "vite",
      foreground: "vite",
    });
    expect(
      patchProjectTerminals(next, file.id, { foreground: null })[0]?.pane
        .files[0]?.foreground,
    ).toBeUndefined();
  });
});

describe("clampDockSize", () => {
  it("clamps a height to the minimum and 70% of the viewport's", () => {
    expect(clampDockSize(10, { width: 1000, height: 400 })).toBe(88);
    expect(clampDockSize(2000, { width: 1600, height: 1200 })).toBe(840);
    expect(clampDockSize(Number.NaN)).toBe(220);
  });

  it("leaves the main view its bar and a composer's room at the window's least height", () => {
    // 520 high: 70% would be 364 and leave 84px over the dock; the floor keeps 312.
    expect(clampDockSize(900, { width: 800, height: 520 })).toBe(208);
    expect(clampDockSize(900, { width: 1280, height: 800 })).toBe(488);
    // A window shorter than the floor and the least dock keeps the least dock.
    expect(clampDockSize(900, { width: 1000, height: 380 })).toBe(88);
  });
});

describe("projectTerminalFileIds", () => {
  it("lists every terminal in every dock", () => {
    const a = newTerminalFile("/tmp/a");
    const b = newTerminalFile("/tmp/b");
    expect(
      projectTerminalFileIds([
        createProjectTerminal("/tmp/a", a),
        createProjectTerminal("/tmp/b", b),
      ]),
    ).toEqual([a.id, b.id]);
  });
});

describe("shownDock", () => {
  const a = createProjectTerminal("/work/a", newTerminalFile("/work/a"));
  const b = createProjectTerminal("/work/b", newTerminalFile("/work/b"));

  it("shows only the shown project's dock, whatever the workspace root is", () => {
    // The selected project's cwd (/work/b) differs from the workspace's projectCwd (/work/a).
    expect(shownDock([a, b], "/work/b", false)).toBe(b);
    expect(shownDock([a, b], "/work/b/", false)).toBe(b);
  });

  it("shows none while the Dev servers pane is open", () => {
    expect(shownDock([a, b], "/work/b", true)).toBeNull();
  });

  it("shows none when the shown project has no dock or its dock is closed", () => {
    expect(shownDock([a], "/work/b", false)).toBeNull();
    expect(shownDock([a, withDockOpen(b, false)], "/work/b", false)).toBeNull();
  });
});
