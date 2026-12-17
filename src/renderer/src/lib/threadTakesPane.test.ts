import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A thread or a new draft he opens takes the pane: a Work view over it (Tasks, Projects) leaves, whether the thread's
 * tab was open (activateTab clears the view) or closed (the history opener does), and each counts as his latest
 * choice (lib/workSwitch.ts `choose`). App.tsx has no unit harness of its own, so its source holds the rule.
 */
const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");
const body = (name: string): string => {
  const start = app.indexOf(`const ${name} = useCallback(`);
  expect(start, name).toBeGreaterThan(-1);
  // To the next declaration at the component's level: one handler, never the next.
  return app.slice(start, app.indexOf("\n  const ", start + 1));
};

describe("a thread or a draft he opens takes the pane", () => {
  it("the history opener clears the Work view once its open still holds, and claims his choice at the press", () => {
    const opener = body("onSelectHistorySession");
    expect(opener).toContain("const mine = o.behind ? null : (o.frameChoice ?? choose());");
    // The Work view and a page over the threads leave when the thread takes the pane, never at the press.
    expect(opener).toMatch(/if \(!o\.behind\) \{\s*showNavigation\(false\);\s*openWorkView\(null\);\s*shell\.closeOverlays\(\);\s*\}\s*selectWorkspaceOfSession/);
    expect(opener.indexOf("shell.closeOverlays()")).toBeGreaterThan(opener.indexOf("await ensureOpenSession"));
    expect(opener.indexOf("openWorkView(null)")).toBeGreaterThan(opener.indexOf('stillChosen(mine, null, "")'));
  });

  it("the neighbour the app picks after an archive or a delete fills the pane behind: no Work view leaves", () => {
    expect(app).toMatch(/onSelectHistorySession\(next\.id, undefined, \{ behind: true \}\)/);
    expect(app).toMatch(/onSelectHistorySession\(plan\.select, undefined, \{ behind: true \}\)/);
    // A neighbour with a tab of its own is switched to behind the view too: activateTab keeps the view for `behind`.
    expect(app).toMatch(/activateTab\(plan\.activeTabId, \{ behind: true \}\)/);
    expect(app).toMatch(/if \(!o\.behind\) \{\s*openWorkView\(null\);\s*shell\.closeOverlays\(\);\s*\}\s*workspaceActions\.activateTab\(id\)/);
    // Before the open, after it, and once more inside the place change's commit (c542e0265).
    expect(body("onSelectHistorySession").match(/focusOpenSession\(sessionId, o\)/g)).toHaveLength(3);
  });

  it("checks the draft owner before writing a draft or uncovering a pane", () => {
    const resolver = body("resolveProjectDraft");
    expect(resolver).toContain("draftTarget(scope, catalog)");
    expect(resolver.indexOf("if (pinned === null) return null")).toBeGreaterThan(-1);
    expect(resolver.indexOf("canOpenDraft(pinned, catalog, key)")).toBeGreaterThan(-1);
    expect(resolver.indexOf("planProjectDraft(")).toBeGreaterThan(resolver.indexOf("canOpenDraft("));
    const open = body("openProjectDraft");
    expect(open.indexOf("if (!draft)")).toBeGreaterThan(-1);
    expect(open.indexOf("openWorkView(null)")).toBeGreaterThan(open.indexOf("if (!draft)"));
    for (const handler of ["onNew", "onNewChat"]) {
      expect(body(handler)).toMatch(/choose\(\);[\s\S]*openProjectDraft\(.*takePane: true/);
    }
  });
});

describe("a pane a Work view or page covers", () => {
  const pane = readFileSync(join(__dirname, "..", "surfaces", "SessionPane.tsx"), "utf8");
  it("stays the appshot's and the panel's, but never tells the host he looks at it", () => {
    expect(pane).toMatch(/useShell\(\(s\) => anyViewOpen\(s\) \|\| s\.settingsOpen\)/);
    expect(pane).toMatch(/const covered = workView !== null \|\| viewOver;/);
    expect(pane).toMatch(/noteActiveSession\(session\.id\);\s*if \(!covered\) serverCommands\.focusSignal\.pane/);
    // The pane's visibility is the tab's alone: a covered pane keeps its transcript and scroll live.
    expect(app).toMatch(/visible=\{tab\.id === shownTabId\}/);
  });
});

describe("a thread link in a Work view or page", () => {
  it("never clears the cover at the press: the Work open port leaves it to the history opener's commit", () => {
    const port = body("openWorkThread");
    expect(port).not.toMatch(/closeOverlays|openWorkView\(null\)/);
  });
});

it("uses the current owner guard for active and parked panes, including the header shortcut", () => {
  expect(app).toContain("const draftWorkspace = oneDocket ? visit : undefined;");
  expect(body("onHeaderNew")).toContain("onNew();");
  expect(body("onSplit")).toContain('openProjectDraft({}, { placement: "beside", dir');
});
