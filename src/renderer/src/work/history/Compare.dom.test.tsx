// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { diffBlocks } from "work-kit/formats/diff";
import { paraText } from "work-kit/editor/para";
import { CompareDoc } from "./Compare";

afterEach(cleanup);

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const block = (id: string, type: string, props: Record<string, unknown>, ...content: unknown[]) => ({ id, type, props, content, children: [] });

/** A compare says what a change did beside the words (docs/agents/work-history.md). */
describe("a formatting change in a compare", () => {
  const before = [block("h", "heading", { level: 1 }, text("Costs")), block("a", "paragraph", {}, text("Doors open at 8:00", { fontSize: "11" })), block("b", "paragraph", {}, text("Plain line"))];
  const after = [
    block("h", "paragraph", { para: paraText({ style: "Title" }) }, text("Costs")),
    block("a", "paragraph", { para: paraText({ lineSpacing: 2 }) }, text("Doors open at 8:00", { fontSize: "14", fontFamily: "Cambria" })),
    block("b", "paragraph", {}, text("Plain line, with more")),
  ];
  const diff = diffBlocks(before, after);

  it("is said in words under its block, in one column and once, on the newer side, side by side", () => {
    const one = render(<CompareDoc diff={diff} layout="one" current={0} title="Budget" />);
    // One comma sentence (`Facts`, the comma drawn after each fact but the last), never a middle dot.
    const said = [...one.container.querySelectorAll("[data-format-words]")].map((el) => [...el.querySelectorAll("[data-slot=facts] > span")].map((f) => f.textContent).join(", "));
    expect(said).toEqual(["Heading 1 becomes Title", "Line spacing set to 2, font set to Cambria, 11 pt becomes 14 pt"]);
    for (const el of one.container.querySelectorAll("[data-format-words]")) expect(el.textContent).not.toContain("·");
    cleanup();
    const two = render(<CompareDoc diff={diff} layout="two" current={0} title="Budget" />);
    expect([...two.container.querySelectorAll("[data-format-words]")].map((el) => [...el.querySelectorAll("[data-slot=facts] > span")].map((f) => f.textContent).join(", "))).toEqual(said);
  });

  it("names the item once: one column under its title, side by side with no title over either column", () => {
    const one = render(<CompareDoc diff={diff} layout="one" current={0} title="Budget" />);
    expect(one.getAllByText("Budget")).toHaveLength(1);
    cleanup();
    const two = render(<CompareDoc diff={diff} layout="sxs" current={0} title="Budget" />);
    expect(two.queryAllByText("Budget")).toHaveLength(0);
  });

  it("says nothing under a block whose words alone changed", () => {
    const view = render(<CompareDoc diff={diffBlocks([before[2]!], [after[2]!])} layout="one" current={0} title="Budget" />);
    expect(view.container.querySelector("[data-format-words]")).toBeNull();
  });

  it("draws the newer side in its style: a Title on the title step, a centred line centred, the older side as it was", () => {
    const aligned = diffBlocks([...before, block("c", "paragraph", {}, text("Matches start on the hour"))], [...after, block("c", "paragraph", { textAlignment: "center" }, text("Matches start on the hour"))]);
    const shape = (root: HTMLElement, words: string) => [...root.querySelectorAll("div.relative")].find((el) => el.textContent === words)!.className;
    const one = render(<CompareDoc diff={aligned} layout="one" current={0} title="Budget" />);
    expect(shape(one.container, "Costs")).toContain("text-lg");
    expect(shape(one.container, "Matches start on the hour")).toContain("text-center");
    cleanup();
    const two = render(<CompareDoc diff={aligned} layout="sxs" current={0} title="Budget" />);
    const [left, right] = [...two.container.querySelectorAll("div.relative")].filter((el) => el.textContent === "Matches start on the hour").map((el) => el.className);
    expect(left).not.toContain("text-center");
    expect(right).toContain("text-center");
    const [oldHead, newTitle] = [...two.container.querySelectorAll("div.relative")].filter((el) => el.textContent === "Costs").map((el) => el.className);
    expect(oldHead).toContain("text-[15px]");
    expect(newTitle).toContain("text-base");
  });
});
