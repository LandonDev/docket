import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* Hit areas reach 24px and insets sit on the 12px line (docs/DESIGN.md "Spacing"). */
const ROOT = resolve(__dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const STRETCH = "after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']";

describe("hit areas and insets", () => {
  it("stretch the small targets to 24px with an ::after", () => {
    // A Working row's task press, 24px or more at every shape: with the host's percent and bar over it, its 16px tally
    // line and 12px more up over the bar (28px), stopping at its own line's foot, so a near miss on the bar folds
    // instead of opening the thread; with the tally alone, its 20px line and 2px above and under (24px).
    const row = read("surfaces/threads/master/MasterRow.tsx");
    expect(row).toContain("relative -mx-1 flex w-fit max-w-[calc(100%+8px)] min-w-0 items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground tabular-nums after:absolute after:inset-x-0 after:content-['']");
    expect(row).toContain('percent !== null ? "h-4 leading-4 after:-top-3 after:bottom-0" : "h-5 leading-5 after:-inset-y-0.5"');
    // A file tab's 16px close: 4px every side.
    expect(read("chrome/SurfaceTabs.tsx")).toContain("pointer-events-auto relative size-4 rounded-sm text-muted-foreground after:absolute after:-inset-1 after:content-['']");
    // 20px actions: 2px above and below.
    expect(read("chrome/MessageQueue.tsx")).toContain("relative h-5 px-1 text-xs font-normal text-muted-foreground after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-['']");
    expect(read("chrome/ConnectionLine.tsx")).toContain("h-5 px-1.5 text-xs font-normal text-muted-foreground after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-['']");
    // Settings' 16px text links: 4px above and below, nothing around them clipping it.
    expect(read("surfaces/settings/Updates.tsx")).toContain(`h-auto px-0 text-xs ${STRETCH}`);
    expect(read("surfaces/settings/computers/Devices.tsx")).toContain(`hover:text-foreground ${STRETCH}`);
    // An account row's action ("Make a new one"): the same 16px link.
    expect(read("aliax/views/accounts/usage.tsx")).toContain(`h-auto px-0 text-xs ${STRETCH}`);
    // The stopped picture's Retry under the box (the Computers page, the browser canvas): the same 16px link.
    expect(read("surfaces/threads/computer/Viewport.tsx")).toContain(`h-auto p-0 text-xs ${STRETCH}`);
    // The tracker uses a 24px row. The computer title extends its 16 or 18px line by 4px on both sides.
    expect(read("work/tracker/TrackerPage.tsx")).toContain("block min-h-6 min-w-0 truncate rounded-sm py-0.5 text-start leading-5");
    const bar = read("surfaces/threads/computer/ComputerBar.tsx");
    expect(bar).toContain(`max-w-full justify-start self-start p-0 font-medium text-foreground ${STRETCH}`);
    expect(bar).toContain('const titleLine = small ? "h-4 text-xs leading-4" : "h-4.5 text-[13px] leading-4.5"');
    // A project's Thread setup disclosure: 24px on its 12px words.
    expect(read("work/shell/ProjectSettings.tsx")).toContain('CollapsibleTrigger className="group/d inline-flex min-h-6 items-center');
  });

  it("end the right panel's header on its rows' 12px Stop column, and start a dock tab's label on the terminal's 12px", () => {
    expect(read("surfaces/RightPanel.tsx")).toContain("border-b border-border px-3");
    // The line variant zeroes the list's padding; 8px on that variant plus the trigger's 4px is 12.
    expect(read("chrome/DockBar.tsx")).toContain("data-[variant=line]:px-2");
    expect(read("components/ui/tabs.tsx")).toContain("group-data-[variant=line]/tabs-list:px-1");
    expect(read("index.css")).toMatch(/\.docket-terminal \{[^}]*padding: 8px 12px;/);
  });
});
