import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocTextBones, ItemBones, ItemSkeleton } from "./ItemBones";

afterEach(cleanup);

const drawn = (root: Element) => [...root.querySelectorAll("[skullet-loading] p")];

describe("a document item's bones", () => {
  it("are drawn by Skullet from sample words, a title's line and paragraphs of ragged lengths, with no hand-drawn bone", () => {
    const { container } = render(<ItemSkeleton />);
    const lines = drawn(container);
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines[0]!.className).toContain("text-lg");
    // Paragraphs in the editor's own type and rhythm, so the text lands on them: 15/24, each block 2px in.
    for (const p of lines.slice(1)) expect(p.className).toContain("py-0.5 text-[15px] leading-6");
    expect(new Set(lines.slice(1).map((p) => p.textContent!.length)).size).toBe(lines.length - 1);
    expect(container.querySelector("[data-slot=skeleton]")).toBeNull();
  });

  it("draw a title known at once as it is, outside the bones, and no sample title beside it", () => {
    const { container, getByRole } = render(<ItemBones title={<h1>Run of show</h1>} />);
    const title = getByRole("heading", { name: "Run of show" });
    expect(title.closest("[skullet-loading]")).toBeNull();
    expect(drawn(container).some((p) => p.className.includes("text-lg"))).toBe(false);
  });

  it("take the margin's room where the pane holds comments, so the column stands where the document's does", () => {
    const wide = render(<ItemBones margin />).container.querySelector("[data-item-bones]")!;
    expect(wide.className).toContain("max-w-[1020px] pr-[296px]");
    cleanup();
    const narrow = render(<ItemBones margin={false} />).container.querySelector("[data-item-bones]")!;
    expect(narrow.className).toContain("max-w-[724px]");
    expect(narrow.className).not.toContain("@min-");
    cleanup();
    // Left to the pane: read off the item's container at the same width as MARGIN_FROM.
    const pane = render(<ItemSkeleton />).container;
    expect(pane.querySelector("[data-item-bones]")!.className).toContain("@min-[1104px]/item:pr-[296px]");
    expect(pane.firstElementChild!.className).toContain("@container/item");
  });

  it("are the editor's own stand-in for the text alone", () => {
    const { container } = render(<DocTextBones />);
    expect(drawn(container).every((p) => !p.className.includes("text-lg"))).toBe(true);
  });
});
