// @vitest-environment jsdom
/** A board row in a selection: ⌘ and Shift pick, a plain click opens, and the selected look. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../../lib/platform", () => ({ IS_MAC: true }));

import { TooltipProvider } from "../../../components/ui/tooltip";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { MasterRowView, type SelectedAs } from "./MasterRow";

afterEach(cleanup);

const meta = { id: "c1", environmentId: "local", title: "Home screen", status: "running", threadType: "implementation", provider: "claude", model: "claude-opus-5-5", reasoning: "high", parentId: null } as unknown as SessionMeta;
const menu = { rowsFor: () => [], onPick: () => {}, onOpenChange: () => {} };

function draw(over: { selected?: SelectedAs | false; onSelect?: (key: string, how: "one" | "run") => void; onOpen?: (id: string) => void; dense?: boolean } = {}) {
  render(
    <TooltipProvider>
      <MasterRowView
        meta={meta}
        digest={{}}
        agents={null}
        landed={false}
        host={null}
        hostGlyph={() => null}
        onOpen={over.onOpen ?? (() => {})}
        menu={menu}
        group={over.dense ? "landed" : "working"}
        dense={over.dense}
        rowKey="k1"
        selected={over.selected}
        onSelect={over.onSelect}
      />
    </TooltipProvider>,
  );
  return document.querySelector<HTMLElement>("[data-board-key='k1']")!;
}
const classes = (el: Element) => el.className.split(/\s+/);

describe("a board row in a selection", () => {
  it("⌘-click picks the one row, Shift-click the run, and neither opens the thread", () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    const row = draw({ onSelect, onOpen });
    fireEvent.click(row, { metaKey: true });
    fireEvent.click(row, { shiftKey: true });
    expect(onSelect.mock.calls).toEqual([
      ["k1", "one"],
      ["k1", "run"],
    ]);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith("c1");
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("a Shift-press selects rows, never the text between them, and the row still takes the focus", () => {
    const row = draw({ onSelect: () => {} });
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, shiftKey: true });
    row.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(row);
    const plain = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    row.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
  });

  it("where nothing can be selected a modified click opens, as before", () => {
    const onOpen = vi.fn();
    const row = draw({ onOpen });
    fireEvent.click(row, { metaKey: true });
    expect(onOpen).toHaveBeenCalledWith("c1");
  });

  it("a press on a control inside the row is that control's: it picks nothing", () => {
    const onSelect = vi.fn();
    const row = draw({ onSelect });
    fireEvent.click(screen.getByRole("button", { name: "Message" }), { metaKey: true });
    expect(onSelect).not.toHaveBeenCalled();
    expect(row.hasAttribute("data-selected")).toBe(false);
  });

  for (const dense of [false, true]) {
    it(`selected, a ${dense ? "one-line" : "two-line"} row is filled muted in place of its hover wash, and says so to a reader`, () => {
      const row = draw({ selected: "only", dense });
      expect(row.getAttribute("data-selected")).toBe("only");
      expect(classes(row)).toContain("bg-muted");
      expect(classes(row)).not.toContain("hover:bg-foreground/5");
      expect(row.querySelector(".sr-only")?.textContent).toBe("Selected");
      // Its actions still show on hover, over the fill.
      expect(row.querySelector("[data-actions]")).toBeTruthy();
    });
  }

  it("at rest it hovers as every row and says nothing of a selection", () => {
    const row = draw();
    expect(row.hasAttribute("data-selected")).toBe(false);
    expect(classes(row)).toContain("hover:bg-foreground/5");
    expect(classes(row)).not.toContain("bg-muted");
    expect([...row.querySelectorAll(".sr-only")].some((el) => el.textContent === "Selected")).toBe(false);
  });

  it("a run of selected rows is one block: a row gives up the corners it shares with a selected neighbour", () => {
    const corners = (as: SelectedAs) => {
      const row = draw({ selected: as });
      const found = classes(row).filter((c) => /^rounded-(none|t-none|b-none)$/.test(c));
      cleanup();
      return found;
    };
    expect(corners("only")).toEqual([]);
    expect(corners("first")).toEqual(["rounded-b-none"]);
    expect(corners("mid")).toEqual(["rounded-none"]);
    expect(corners("last")).toEqual(["rounded-t-none"]);
  });
});
