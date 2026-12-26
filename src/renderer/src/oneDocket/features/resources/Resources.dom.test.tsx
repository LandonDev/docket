// @vitest-environment jsdom
/**
 * Every row and tile says its kind in its own words, at both widths the pane has (docs/agents/resources.md "What
 * counts"): the wide line and the narrow line are both in the DOM, one hidden by the pane's container query.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MadeRow } from "@shared/contract-resources-made";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { sessionStore } from "../../../lib/tcserver/store";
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

const { request } = vi.hoisted(() => ({ request: vi.fn((): Promise<unknown> => new Promise(() => {})) }));
vi.mock("../../../lib/connection", async (original) => {
  const real = await original<typeof import("../../../lib/connection")>();
  return { ...real, registry: Object.assign(Object.create(real.registry), { linkOf: () => ({ request }) }) };
});
class Still {
  observe() {}
  disconnect() {}
  unobserve() {}
}
globalThis.ResizeObserver ??= Still as unknown as typeof ResizeObserver;

const answer = { rows: ROWS as Made[], pending: false };
vi.mock("./useMade", () => ({
  useMade: () => ({ ...answer, counts: {}, answered: 1, unanswered: [], more: false, loadingMore: false, loadMore() {}, retry() {} }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(answer, { rows: ROWS, pending: false });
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

it("asks once for the masters its rows are housed under, which may be archived, and for none on a master's own face", () => {
  const hold = vi.spyOn(sessionStore, "hold").mockImplementation(() => () => {});
  const housed = (id: string, masterId: string) => made(id, "file", id, { house: { masterId, projectId: null, workspaceId: null } });
  Object.assign(answer, { rows: [housed("6", "m1"), housed("7", "m1"), housed("8", "m2")] });
  draw();
  expect(hold).not.toHaveBeenCalled();
  cleanup();
  render(
    <TooltipProvider>
      <Resources ports={{ getRoute: () => ({}) } as unknown as FramePorts} asks={[]} viewKey="test" houseOf={() => null} />
    </TooltipProvider>,
  );
  expect(hold.mock.calls).toEqual([[["m1", "m2"]]]);
  hold.mockRestore();
});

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

describe("a master's page", () => {
  const at = (h: number) => new Date(new Date(now).setHours(h, 5, 0, 0)).getTime();
  const master = { ...by, sessionId: "m", title: "Launch" };
  const page = made("page:m:p3", "page", "Status", {
    by: master,
    shown: true,
    about: "Where does it stand?",
    filed: true,
    madeAt: at(9),
    changedAt: at(9),
    earlier: [{ id: "page:m:p1", title: "Status", madeAt: at(8), changedAt: at(8), open: { at: "saved" }, shown: true, about: "What is left?" }],
  });

  it("says what it was about after its kind, and shows the earlier ones with one press", () => {
    Object.assign(answer, { rows: [page] });
    draw();
    expect(linesOf("Status")).toEqual(expect.arrayContaining(["Page: Where does it stand?"]));
    expect(screen.queryByText("What is left?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 earlier of Status" }));
    fireEvent.click(screen.getByText("What is left?"));
    expect(request).toHaveBeenCalledWith("resources.made.change", { act: "open", id: "page:m:p1" }, { retry: false });
  });

  it("draws the live page in its tile until its host has a picture of it, and earlier pages as tiles", () => {
    keepView("test", "previews");
    Object.assign(answer, { rows: [{ ...page, previews: { light: "data:image/svg+xml;base64,x", dark: "data:image/svg+xml;base64,x" } }] });
    const view = draw();
    expect(view.container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 earlier of Status" }));
    expect(screen.getByRole("button", { name: /^Status, Page: What is left\?, Launch, / })).toBeTruthy();
    cleanup();
    Object.assign(answer, { rows: [{ ...page, previews: { light: "data:image/png;base64,x", dark: "data:image/png;base64,x" } }] });
    expect(draw().container.querySelectorAll("img")).toHaveLength(1);
  });

  it("opens live with its words, and goes to its place in the transcript with one press", async () => {
    const about = "Where does it stand?\nAnd what is left?";
    request.mockResolvedValue({ page: { sessionId: "m", pageId: "p3", title: "Status", kit: 0 }, about, at: { sessionId: "m", seq: 41 } });
    Object.assign(answer, { rows: [page] });
    const openThread = vi.fn();
    render(
      <TooltipProvider>
        <Resources ports={{ openThread, identity: { wireHost: (env: string) => env + "-wire" } } as unknown as FramePorts} asks={[]} viewKey="test" />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByText("Status"));
    await waitFor(() => expect(document.querySelector("[data-page-about]")?.textContent).toContain(about));
    expect(document.querySelector("iframe")?.getAttribute("src")).toContain("p3");
    fireEvent.click(screen.getByText("Show in transcript"));
    await waitFor(() => expect(openThread).toHaveBeenCalledWith({ host: "local-wire", sessionId: "m" }, 41));
    expect(document.querySelector("[data-page-about]")).toBeNull();
  });

  it("says the same words over its sealed copy once the live page is gone", async () => {
    request.mockResolvedValue({ html: "<p>kept</p>", about: "Where does it stand?" });
    Object.assign(answer, { rows: [page] });
    draw();
    fireEvent.click(screen.getByText("Status"));
    await waitFor(() => expect(document.querySelector("[data-page-about]")?.textContent).toBe("Where does it stand?"));
    expect(document.querySelector("iframe")?.getAttribute("sandbox")).toBe("");
    expect(screen.queryByText("Show in transcript")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.querySelector("[data-page-about]")).toBeNull());
  });
});

describe("the empty state", () => {
  it("keeps the find while a cleared find that matched nothing reloads, and keeps an empty scope's words on a refresh", () => {
    const { rerender } = draw();
    const again = () =>
      rerender(
        <TooltipProvider>
          <Resources ports={{ getRoute: () => ({}) } as unknown as FramePorts} asks={[]} viewKey="test" />
        </TooltipProvider>,
      );
    const find = screen.getAllByLabelText("Find in Resources")[0];
    Object.assign(answer, { rows: [] });
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches")).toBeTruthy();
    Object.assign(answer, { pending: true });
    fireEvent.change(find, { target: { value: "" } });
    expect(screen.getAllByLabelText("Find in Resources")[0]).toBe(find);
    expect(screen.queryByText("Nothing made for you yet")).toBeNull();
    Object.assign(answer, { pending: false });
    again();
    expect(screen.getByText("Nothing made for you yet")).toBeTruthy();
    expect(screen.queryAllByLabelText("Find in Resources")).toEqual([]);
    Object.assign(answer, { pending: true });
    again();
    expect(screen.getByText("Nothing made for you yet")).toBeTruthy();
    expect(screen.queryAllByLabelText("Find in Resources")).toEqual([]);
  });

  it("clears a find that matched nothing from its empty state", () => {
    draw();
    Object.assign(answer, { rows: [] });
    fireEvent.change(screen.getAllByLabelText("Find in Resources")[0], { target: { value: "zzz" } });
    expect(screen.getByText("Narrowed to “zzz”")).toBeTruthy();
    fireEvent.click(screen.getByText("Clear filters"));
    expect(screen.getByText("Nothing made for you yet")).toBeTruthy();
    expect(screen.queryByText("Clear filters")).toBeNull();
  });
});
