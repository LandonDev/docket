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
    expect(door).toMatch(/^const onSelectProject = useCallback\(\s*\(path: string\) =>\s*\/\/[^\n]*\n\s*changePlace\(placeKind\(normalizeProjectPath\(path\)/);
    expect(door.indexOf("choose()")).toBeGreaterThan(door.indexOf("changePlace("));
    expect(app).toContain("workEnterPort.set(onSelectProject)");
  });

  it("wraps the Chats and the Work Chats rows in their own kinds", () => {
    expect(app).toContain('const onOpenChats = useCallback(() => changePlace("code", () => {');
    expect(app).toContain('const onOpenWorkChats = useCallback(() => changePlace("work", () => {');
  });

  it("wraps a thread opened in another kind's place, seen or not, its view and page closing inside", () => {
    const door = body("onSelectHistorySession");
    expect(door).toContain("changePlace(kindOfSession(held), () => void focusOpenSession(sessionId, o))");
    const last = door.lastIndexOf("changePlace(kindOfSession(session), () => {");
    expect(last).toBeGreaterThan(-1);
    expect(door.indexOf("takePane();", last)).toBeGreaterThan(last);
  });
});
