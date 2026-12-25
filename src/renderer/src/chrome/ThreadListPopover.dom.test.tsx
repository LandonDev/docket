// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThreadListPopover, type ListedThread } from "./ThreadListPopover";

afterEach(cleanup);

const now = Date.now();
const threads: ListedThread[] = [
  { id: "a", title: "Fix the rail", type: "implementation", updatedAt: now - 5 * 60_000 },
  { id: "b", title: "Plan the dock", type: "planning", updatedAt: now - 3 * 3_600_000 },
];

const row = (id: string) => document.querySelector<HTMLElement>(`[data-listed="${id}"]`)!;

describe("ThreadListPopover", () => {
  it("puts each row's age at its end in tabular-nums, on the row's one line", () => {
    render(<ThreadListPopover heading="Recent" threads={threads} onPick={() => {}} />);
    const age = row("a").querySelector<HTMLElement>("[data-listed-age]")!;
    expect(age.textContent).toMatch(/5m/);
    expect(age.className).toContain("tabular-nums");
    // At the row's end, outside the title's column: no second line under the title.
    expect(age.closest('[data-slot="item-content"]')).toBeNull();
    expect(age.closest('[data-slot="item-actions"]')!.className).toContain("text-xs");
    expect(row("a").querySelector('[data-slot="item-description"]')).toBeNull();
    // A recent row has no Restore, and its age never fades.
    expect(row("a").querySelector("[data-listed-restore]")).toBeNull();
    expect(age.className).not.toContain("group-hover/item:opacity-0");
  });

});
