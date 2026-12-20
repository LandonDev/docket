// @vitest-environment jsdom
/**
 * Every row and tile says its kind in its own words, at both widths the pane has (docs/agents/resources.md "What
 * counts"): the wide line and the narrow line are both in the DOM, one hidden by the pane's container query.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MadeRow } from "@shared/contract-resources-made";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { FramePorts } from "../../ports";
import { keepView, type Made } from "./model";
import { Resources } from "./Resources";

const by = { sessionId: "s", title: "Maker", provider: "claude", model: "m", reasoning: null };
const house = { masterId: null, projectId: null, workspaceId: null };
const now = Date.now();
const made = (id: string, kind: MadeRow["kind"], title: string, more: Partial<MadeRow> = {}): Made => ({
  id,
  environmentId: "local",
  kind,
  title,
  by,
  house,
  madeAt: now,
  changedAt: now,
  open: { at: "saved" },
  ...more,
});
const ROWS: Made[] = [
  made("1", "page", "Launch brief", { open: { at: "page", sessionId: "s", pageId: "p" } }),
  made("2", "board", "Plan of record"),
  made("3", "looks", "Header sketches", { count: { n: 4, noun: "pictures" } }),
  made("4", "document", "Release notes"),
  made("5", "file", "Budget.pdf"),
];

vi.mock("./useMade", () => ({
  useMade: () => ({ rows: ROWS, counts: {}, pending: false, answered: 1, unanswered: [], more: false, loadingMore: false, loadMore() {}, retry() {} }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const draw = () =>
  render(
    <TooltipProvider>
      <Resources ports={{ getRoute: () => ({}) } as unknown as FramePorts} asks={[]} viewKey="test" />
    </TooltipProvider>,
  );

/** The lines under a title: its row's or tile's own text, wide and narrow. */
const linesOf = (title: string) => {
  const item = screen.getByText(title).closest("button")!;
  return [...item.querySelectorAll("span.text-xs")].map((s) => s.textContent);
};

describe("the kind on every row and tile", () => {
  it("leads each list row's second line, wide and narrow", () => {
    draw();
    expect(linesOf("Launch brief")).toEqual(expect.arrayContaining(["Page", "Page, Maker"]));
    expect(linesOf("Plan of record")).toEqual(expect.arrayContaining(["Board", "Board, Maker"]));
    expect(linesOf("Header sketches")).toEqual(expect.arrayContaining(["4 pictures", "Pictures, Maker"]));
    expect(linesOf("Release notes")).toEqual(expect.arrayContaining(["Document", "Document, Maker"]));
    expect(linesOf("Budget.pdf")).toEqual(expect.arrayContaining(["File", "File, Maker"]));
  });

  it("leads each tile's second line, wide and narrow", () => {
    keepView("test", "previews");
    draw();
    const tile = (title: string) => [...screen.getByRole("button", { name: new RegExp(`^${title},`) }).querySelectorAll("span.col-start-2")].map((s) => s.textContent);
    expect(tile("Launch brief")[0]).toBe("Page, Maker");
    expect(tile("Launch brief")[1]).toMatch(/^Page, [^,]+$/);
    expect(tile("Header sketches")[0]).toBe("4 pictures, Maker");
    expect(tile("Header sketches")[1]).toMatch(/^Pictures, /);
    expect(tile("Budget.pdf")[0]).toBe("File, Maker");
    expect(tile("Plan of record")[1]).toMatch(/^Board, /);
  });
});
