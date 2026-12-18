import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every door that can move the window to a place of another light or dark lands its whole commit in one picture
 *  (`changePlace`, lib/placeChange.ts), naming the scheme it goes to: the theme and the place change together, never a
 *  frame of either alone. */
describe("the doors to a place", () => {
  const app = readFileSync(join(__dirname, "../shell/AppShell.tsx"), "utf8");
  const body = (name: string): string => {
    const start = app.indexOf(`const ${name} = useCallback(`);
    expect(start, name).toBeGreaterThan(-1);
    return app.slice(start, app.indexOf("\n  );\n", start));
  };

  it("wraps a workspace row (and Work's pages entering a job through workEnterPort) whole", () => {
    const door = body("onSelectProject");
    // The choice is claimed at the press; the writes, and a page's own view after them, land inside the one picture.
    const press = door.indexOf("choose();");
    const commit = door.indexOf("changePlace(schemeAt(normalizeProjectPath(path), catalog), () => {");
    const rail = door.indexOf("enterProject(path);");
    expect(press).toBeGreaterThan(-1);
    expect(commit).toBeGreaterThan(press);
    expect(rail).toBeGreaterThan(commit);
    expect(door.indexOf("after?.();")).toBeGreaterThan(rail);
    expect(app).toContain("workEnterPort.set(onSelectProject)");
  });

  it("wraps the Chats and the Work Chats rows, places in no workspace, in dark", () => {
    expect(body("onOpenChats")).toContain('changePlace("dark",');
    expect(body("onOpenWorkChats")).toContain('changePlace("dark",');
  });

  it("wraps a thread opened in another kind's place, seen or not, its view and page closing inside", () => {
    const door = body("onSelectHistorySession");
    // Held and cold threads use the same guard at the actual theme commit.
    expect(door).toContain('mine === null || stillChosen(mine, null, "")');
    const deferred = door.indexOf("changePlace(schemeOfSession(target), () => {");
    expect(deferred).toBeGreaterThan(-1);
    expect(door.indexOf("if (current()) show();", deferred)).toBeGreaterThan(deferred);
    expect(door).toContain("return commit(held, () => focusOpenSession(sessionId, o));");
    const last = door.indexOf("return commit(session, () => {");
    expect(last).toBeGreaterThan(-1);
    const open = door.indexOf("if (focusOpenSession(sessionId, o)) return;", last);
    expect(open).toBeGreaterThan(last);
    expect(door.indexOf("takePane();", last)).toBeGreaterThan(open);
  });
});

/** M4: the first frame never waits on a host for a thread the rail already knows. */
describe("a landing's first frame", () => {
  const app = readFileSync(join(__dirname, "../shell/AppShell.tsx"), "utf8");
  const body = (name: string): string => {
    const start = app.indexOf(`const ${name} = useCallback(`);
    return app.slice(start, app.indexOf("\n  );\n", start));
  };

  it("takes the tab in the press's own task from the meta the rail holds, before anything is awaited", () => {
    const door = body("openLanding");
    const held = door.indexOf("const held = heldSession(sessionId);");
    expect(held).toBeGreaterThan(-1);
    expect(door.indexOf("await")).toBeGreaterThan(held);
    expect(door).toContain("const session = held ?? (await ensureOpenSession(sessionId));");
  });

  it("drops a host's late answer when he has gone to another place meanwhile", () => {
    expect(body("openLanding")).toContain("if (!held && normalizeProjectPath(projectStore.getState().projectCwd) !== normalizeProjectPath(cwd)) return;");
  });

  it("opens a held thread with no wait on its rows: the pane loads them under its own bones", () => {
    const start = app.indexOf("const heldSession = useCallback(");
    const held = app.slice(start, app.indexOf("}, []);", start));
    expect(held).not.toContain("await");
    expect(held).toContain("sessionStore.isProvisional(sessionId)");
    expect(body("ensureOpenSession").indexOf("heldSession(sessionId)")).toBeLessThan(body("ensureOpenSession").indexOf("await"));
    expect(readFileSync(join(__dirname, "../surfaces/PaneTree.tsx"), "utf8")).toContain('if (!loaded) void sessionStore.ensureLoaded(id, "pane")');
  });
});
