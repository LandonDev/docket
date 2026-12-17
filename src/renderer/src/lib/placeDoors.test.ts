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

  it("follows a split or focused thread before Work can park the tab", () => {
    const split = body("openSessionBeside");
    expect(split).toContain("workspaceActions.splitBeside(");
    expect(split.indexOf("project.followSession(session)")).toBeGreaterThan(split.indexOf("workspaceActions.splitBeside("));
    expect(body("onFocusPane")).toContain("project.followSession(session)");
  });

  it("wraps a workspace row (and Work's pages entering a job through workEnterPort) whole", () => {
    const door = body("onSelectProject");
    // The choice is claimed at the press; the writes, and a page's own view after them, land inside the one picture.
    const press = door.indexOf("const mine = choose();");
    const commit = door.indexOf("changePlace(placeKind(normalizeProjectPath(path), catalog), () => {");
    const guard = door.indexOf('if (oneDocket && !stillChosen(mine, null, "")) return;');
    const direct = door.indexOf("if (oneDocket && after) return enterWorkPage(path, after, openLanding);");
    const rail = door.indexOf("enterProject(path, oneDocket ? mine : undefined);");
    expect(press).toBeGreaterThan(-1);
    const frame = door.indexOf("return frameRail.current(selected, after);");
    expect(frame).toBeGreaterThan(press);
    expect(commit).toBeGreaterThan(frame);
    expect(guard).toBeGreaterThan(commit);
    const owner = door.indexOf("if (selected && !currentCopy(selected, workspaceStore.getSnapshot())) return;");
    expect(owner).toBeGreaterThan(guard);
    const online = door.indexOf('if (selected && registry.statusOf(selected.environmentId).transport !== "open") return;');
    expect(online).toBeGreaterThan(owner);
    expect(direct).toBeGreaterThan(online);
    expect(rail).toBeGreaterThan(direct);
    expect(door.indexOf("after?.();")).toBeGreaterThan(rail);
    expect(app).toContain("workEnterPort.set(onSelectProject)");
  });

  it("claims navigation on an actual split focus change from pointer or keyboard", () => {
    const focus = body("onFocusPane");
    const press = focus.indexOf("if (oneDocketEnabled() && currentActiveTab()?.focusedId !== paneId) choose();");
    expect(press).toBeGreaterThan(-1);
    expect(focus.indexOf("workspaceActions.focusPane(paneId)")).toBeGreaterThan(press);
    expect(body("onFocusDir")).toContain("if (next) onFocusPane(next);");
  });

  it("wraps the Chats and the Work Chats rows in their own kinds", () => {
    const places = readFileSync(join(__dirname, "../oneDocket/switch/places.ts"), "utf8");
    const press = places.indexOf("const mine = frame ? choose() : undefined;");
    const commit = places.indexOf("changePlace(kind, () => {");
    const guard = places.indexOf('if (!stillChosen(mine, before, before?.workspaceId ?? "")) return;');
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
    // Held and cold threads use the same guard at the actual theme commit.
    expect(door).toContain('if (mine !== null && !stillChosen(mine, null, "")) return false;');
    expect(door).toContain('if (owner && !owner()) throw new Error("Thread owner changed");');
    const guard = door.indexOf("if (!current()) return;", door.indexOf("const run = () => {"));
    const linked = door.indexOf("if (o.owner) project.enterWorkspace(");
    expect(guard).toBeGreaterThan(-1);
    expect(linked).toBeGreaterThan(guard);
    expect(door.indexOf("show();")).toBeGreaterThan(linked);
    expect(door).toContain("if (!owner) return changePlace(kindOfSession(target), run);");
    const deferred = door.indexOf("changePlace(kindOfSession(target), () => {");
    expect(deferred).toBeGreaterThan(-1);
    const run = door.indexOf("run();", deferred);
    expect(run).toBeGreaterThan(deferred);
    expect(door.indexOf("resolve();", deferred)).toBeGreaterThan(run);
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

describe("one computer through native choices", () => {
  const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
  it("passes the selected row to the frame before changing the active environment", () => {
    const door = app.slice(app.indexOf("const switchToEnvironment ="), app.indexOf("const onStepEnvironment ="));
    const route = door.indexOf("return frameRail.current(target)");
    expect(route).toBeGreaterThan(door.indexOf("const target ="));
    expect(door.indexOf("environment.follow(id,")).toBeGreaterThan(route);
    expect(door.indexOf("choose();")).toBeGreaterThan(0);
  });
  it("a new draft folder choice cancels every older open before any write", () => {
    const door = app.slice(app.indexOf("const onCwdChange ="), app.indexOf("const onDraftFile ="));
    const claim = door.indexOf("framed ? choose()");
    expect(door.indexOf("registerDraftFolder(sessionId, normalized, computer, mine)")).toBeGreaterThan(claim);
    expect(claim).toBeGreaterThan(0);
    expect(door.indexOf("project.enterWorkspace")).toBeGreaterThan(claim);
    expect(door.indexOf("setSessions")).toBeGreaterThan(claim);
  });
});
