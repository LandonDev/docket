// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { leaveParked, PARKED } from "./parked";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a parked place", () => {
  it("lets go of the focus it holds once parked, and leaves focus elsewhere alone", () => {
    const tab = document.createElement("div");
    const field = document.createElement("input");
    tab.append(field);
    const outside = document.createElement("button");
    document.body.append(tab, outside);
    field.focus();
    leaveParked();
    expect(document.activeElement).toBe(field);
    tab.setAttribute("data-parked", "");
    expect(tab.matches(PARKED)).toBe(true);
    leaveParked();
    expect(document.activeElement).toBe(document.body);
    outside.focus();
    leaveParked();
    expect(document.activeElement).toBe(outside);
  });

  it("is how App parks every tab, the one under a Work view included, and the board under a page: a mark and a class, no inert or aria-hidden", () => {
    const app = readFileSync(join(__dirname, "../shell/AppShell.tsx"), "utf8");
    expect(app).toContain("data-parked={tab.id !== shownTabId || workViewShown || undefined}");
    expect(app).toContain('className={`${tab.id !== shownTabId || workViewShown ? "tab-parked " : ""}absolute inset-0 flex h-full min-h-0 flex-col`}');
    // Parked by CSS alone under a Work view: its panes stay live, so coming back re-renders nothing it missed
    // (telling them they were hidden made the way back to a heavy code place re-render its whole transcript).
    expect(app).toContain("visible={tab.id === shownTabId}");
    expect(app).toContain("data-parked={boardParked || undefined}");
    expect(app).toContain("useLayoutEffect(leaveParked, [boardParked, shownTabId, workViewShown]);");
    expect(app).not.toMatch(/inert=\{tab\.id/);
  });
});
