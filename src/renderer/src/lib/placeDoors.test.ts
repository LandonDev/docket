import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every door that can move the window to a place of the other kind lands its whole commit in one picture
 *  (`changePlace`, lib/placeScheme.ts): the theme and the place change together, never a frame of either alone. */
describe("the doors to a place", () => {
  const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
  const body = (name: string): string => {
    const start = app.indexOf(`const ${name} = useCallback(`);
    expect(start, name).toBeGreaterThan(-1);
    return app.slice(start, app.indexOf("\n  );\n", start));
  };

  it("wraps a workspace row (and Work's pages entering a job through workEnterPort) whole", () => {
    const door = body("onSelectProject");
    // The choice is claimed at the press; the writes, and a page's own view after them, land inside the one picture.
    const press = door.indexOf("const mine = choose();");
    const commit = door.indexOf("changePlace(placeKind(normalizeProjectPath(path), workspaceStore.getSnapshot()), () => {");
    const guard = door.indexOf('if (oneDocket && !stillChosen(mine, null, "")) return;');
    const direct = door.indexOf("if (oneDocket && after) return enterWorkPage(path, after, openLanding);");
    const rail = door.indexOf("enterProject(path, oneDocket ? mine : undefined);");
    expect(press).toBeGreaterThan(-1);
    expect(commit).toBeGreaterThan(press);
    expect(guard).toBeGreaterThan(commit);
    expect(direct).toBeGreaterThan(guard);
    expect(rail).toBeGreaterThan(direct);
    expect(door.indexOf("after?.();")).toBeGreaterThan(rail);
    expect(app).toContain("workEnterPort.set(onSelectProject)");
  });

  it("wraps the Chats and the Work Chats rows in their own kinds", () => {
    const places = readFileSync(join(__dirname, "../oneDocket/switch/places.ts"), "utf8");
    const press = places.indexOf("const mine = frame ? choose() : undefined;");
    const commit = places.indexOf("changePlace(kind, () => {");
    const guard = places.indexOf('if (!stillChosen(mine, null, "")) return;');
    expect(press).toBeGreaterThan(-1);
    expect(commit).toBeGreaterThan(press);
    expect(guard).toBeGreaterThan(commit);
    expect(places.indexOf("shell.closeOverlays()")).toBeGreaterThan(guard);
    expect(places.indexOf("enter(mine)")).toBeGreaterThan(guard);
    expect(app).toContain('const onOpenChats = useCallback(() => changeChats(oneDocket, "code", (choice) => {');
    expect(app).toContain('const onOpenWorkChats = useCallback(() => changeChats(oneDocket, "work", (choice) => {');
  });

  it("wraps a thread opened in another kind's place, seen or not, its view and page closing inside", () => {
    const door = body("onSelectHistorySession");
    const seen = door.indexOf("changePlace(kindOfSession(held), () => {");
    expect(seen).toBeGreaterThan(-1);
    const seenCommit = door.slice(seen, door.indexOf("});", seen));
    const seenGuard = seenCommit.indexOf('if (mine !== null && !stillChosen(mine, null, "")) return;');
    expect(seenGuard).toBeGreaterThan(-1);
    expect(seenCommit.indexOf("focusOpenSession(sessionId, o);")).toBeGreaterThan(seenGuard);
    const last = door.lastIndexOf("changePlace(kindOfSession(session), () => {");
    expect(last).toBeGreaterThan(-1);
    expect(door.indexOf("takePane();", last)).toBeGreaterThan(last);
    // The commit may come a frame later: it checks his choice and an existing tab again before it writes.
    const commit = door.slice(last);
    const take = commit.indexOf("takePane();");
    const chosen = commit.indexOf('if (mine !== null && !stillChosen(mine, null, "")) return;');
    const open = commit.indexOf("if (focusOpenSession(sessionId, o)) return;");
    // Each guard is there (an absent one reads -1 and would pass a bare order check), and before the writes.
    expect(chosen).toBeGreaterThan(-1);
    expect(open).toBeGreaterThan(-1);
    expect(chosen).toBeLessThan(take);
    expect(open).toBeLessThan(take);
  });
});

/** M4: the first frame never waits on a host for a thread the rail already knows. */
describe("a landing's first frame", () => {
  const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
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
