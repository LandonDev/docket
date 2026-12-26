// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProjectPlanState } from "@server/shared/contract-projectplan";

let planState: ProjectPlanState | null | undefined = null;
vi.mock("../lib/projectPlan", () => ({ useProjectPlan: () => planState }));
vi.mock("../stores/project", () => ({ useProject: () => "p1" }));
vi.mock("../hooks/usePlanFile", () => ({ usePlanFile: () => "# The plan" }));
vi.mock("../surfaces/threads/ProjectPlanCard", () => ({ ProjectPlanOptions: ({ session }: { session: { title: string } }) => <p>{`Options of ${session.title}`}</p> }));

import { MENU_ROW } from "../components/ui/menu-row";
import { sessionStore } from "../lib/tcserver/store";
import { dialogsChunk } from "../surfaces/chunks";
import { FakeMetaLink, wireMeta } from "../test/fakeMetaLink";
import { ProjectPlanChip } from "./ProjectPlanChip";

const base: ProjectPlanState = {
  projectId: "p1",
  path: "/repo/.temp-code/plans/project.md",
  exists: true,
  pinned: false,
  sessionId: "pp",
  complete: true,
  milestones: [
    { index: 1, title: "A", done: true },
    { index: 2, title: "B", done: true },
    { index: 3, title: "C", done: true },
    { index: 4, title: "D", done: false },
    { index: 5, title: "E", done: false },
    { index: 6, title: "F", done: false },
    { index: 7, title: "G", done: false },
  ],
  missing: [],
};

// The options are drawn from a lazy chunk: a busy machine takes seconds to load it.
beforeAll(() => dialogsChunk.load(), 60_000);
afterEach(cleanup);

describe("ProjectPlanChip", () => {
  it("is absent without a project plan", () => {
    planState = null;
    render(<ProjectPlanChip />);
    expect(screen.queryByText(/Plan/)).toBeNull();
    planState = undefined;
    render(<ProjectPlanChip />);
    expect(screen.queryByText(/Plan/)).toBeNull();
  });

  it("says Plan while the plan exists, and counts the milestones once it is the project's plan", () => {
    planState = base;
    const view = render(<ProjectPlanChip />);
    expect(screen.getByText("Plan")).toBeTruthy();
    view.unmount();
    planState = { ...base, pinned: true };
    render(<ProjectPlanChip />);
    const chip = screen.getByRole("button");
    expect(chip.textContent).toBe("Plan3/7");
    expect(chip.textContent).not.toMatch(/ · /);
    expect(chip.hasAttribute("title")).toBe(false);
  });

  it("opens a popover whose first row opens the plan: a menu row with its glyph", async () => {
    planState = base;
    render(<ProjectPlanChip />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    const open = (await screen.findByText("Open the plan")).closest("button")!;
    for (const c of [...MENU_ROW.split(" "), "h-7"]) expect(open.className.split(/\s+/)).toContain(c);
    expect(open.className).not.toContain("h-8");
    expect(open.querySelector("svg")).toBeTruthy();
  });

  it("offers the plan's options though the thread that wrote it is archived", async () => {
    planState = base;
    const link = Object.assign(new FakeMetaLink(), { features: ["list.ids"] });
    link.request = ((method: string, params?: { ids?: string[] }) =>
      Promise.resolve(method === "session.list" ? (params?.ids ? [wireMeta("pp", { title: "The harbour plan", archived: true })] : []) : null)) as typeof link.request;
    sessionStore.attach(link);
    await sessionStore.ready();
    render(<ProjectPlanChip />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button"));
    });
    expect(await screen.findByText("Options of The harbour plan")).toBeTruthy();
    sessionStore.reset();
  });
});
