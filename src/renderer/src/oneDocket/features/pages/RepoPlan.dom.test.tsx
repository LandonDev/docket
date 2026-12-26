// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectPlanState } from "@server/shared/contract-projectplan";
import { registry } from "../../../lib/connection";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { planFolders, planOf, RepoPlan } from "./RepoPlan";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const target = { environmentId: "box", workspaceId: "w", cwd: "/src" };
const project = (id: string, cwd: string, createdAt: number, over: Partial<ProjectMeta> = {}) =>
  ({ id, environmentId: "box", workspaceId: "w", name: id, cwd, mode: cwd === "/src" ? "local" : "worktree", archived: false, createdAt, ...over }) as ProjectMeta;
const plan = (projectId: string, sessionId: string | null): ProjectPlanState =>
  ({ projectId, path: "/src/PROJECT.md", exists: true, sessionId }) as ProjectPlanState;

function mount(projects: ProjectMeta[], answers: Record<string, ProjectPlanState | null | "fails">, cwd = target.cwd) {
  const workspaces = [{ id: "w", environmentId: "box", name: "Source", path: "/src", git: true, createdAt: 1 }] as WorkspaceMeta[];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ workspaces, projects } as ReturnType<typeof workspaceStore.getSnapshot>);
  const request = vi.fn(async (method: string, { projectId }: { projectId: string }) => {
    if (answers[projectId] === "fails") throw new Error("gone");
    return method === "projectPlan.get" ? answers[projectId] ?? null : null;
  });
  const asked = () => request.mock.calls.filter(c => c[0] === "projectPlan.get").map(c => c[1].projectId);
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as unknown as ReturnType<typeof registry.link>);
  vi.spyOn(sessionStore, "get").mockImplementation(id => ({ id, createdAt: id === "new" ? 9 : 1 }) as ReturnType<typeof sessionStore.get>);
  const open = vi.spyOn(sessionStore, "requestOpen").mockImplementation(() => {});
  const close = vi.fn();
  render(<RepoPlan target={{ ...target, cwd }} close={close} />);
  return { asked, open, close };
}

it("opens one plan with no question for projects that share a folder", async () => {
  const { asked, open, close } = mount(
    [project("alpha", "/src", 1), project("beta", "/src/", 2), project("gone", "/src", 3, { archived: true })],
    { alpha: plan("alpha", null), beta: plan("beta", "new") });
  fireEvent.click(await screen.findByRole("button", { name: "Open the plan" }));
  expect(asked()).toEqual(["alpha", "beta"]);
  expect(open).toHaveBeenCalledWith("new");
  expect(close).toHaveBeenCalled();
  expect(screen.queryByText("alpha")).toBeNull();
});

it("opens the repo's own plan, or the one of the folder the thread works in, and never asks which", async () => {
  const projects = [project("wt", "/trees/parser", 1), project("alpha", "/src", 2)];
  const repo = mount(projects, { alpha: plan("alpha", "old") });
  await screen.findByRole("button", { name: "Open the plan" });
  expect(repo.asked()).toEqual(["alpha"]);
  expect(screen.queryByText("parser")).toBeNull();
  cleanup();
  const tree = mount(projects, { wt: plan("wt", "old") }, "/trees/parser");
  await screen.findByRole("button", { name: "Open the plan" });
  expect(tree.asked()).toEqual(["wt"]);
});

it("says so when no project of the folder has a plan", async () => {
  mount([project("alpha", "/src", 1), project("beta", "/src", 2)], {});
  expect(await screen.findByText("No project plan")).toBeTruthy();
});

it("opens the plan one project answers with though another's answer fails, and says so only when none answers", async () => {
  const { open } = mount([project("alpha", "/src", 1), project("beta", "/src", 2)], { alpha: "fails", beta: plan("beta", "new") });
  fireEvent.click(await screen.findByRole("button", { name: "Open the plan" }));
  expect(open).toHaveBeenCalledWith("new");
  cleanup();
  mount([project("alpha", "/src", 1), project("beta", "/src", 2)], { alpha: "fails", beta: "fails" });
  expect(await screen.findByText("Could not load the plan.")).toBeTruthy();
});

it("groups by folder and takes the newest plan thread of a folder", () => {
  expect(planFolders([{ id: "b", cwd: "/src/", createdAt: 2 }, { id: "a", cwd: "/src", createdAt: 1 }, { id: "t", cwd: "C:\\trees\\site" }], { name: "Source", path: "/src" })
    .map(f => [f.label, f.ids])).toEqual([["Source", ["a", "b"]], ["site", ["t"]]]);
  const at = (id: string) => ({ old: 1, new: 9 })[id] ?? 0;
  expect(planOf([plan("a", "old"), null, plan("b", "new")], at)?.projectId).toBe("b");
  expect(planOf([null, plan("a", null), plan("b", "old")], at)?.projectId).toBe("b");
  expect(planOf([null, plan("a", null)], at)?.projectId).toBe("a");
  expect(planOf([null], at)).toBeNull();
});

it("takes the newest plan by its thread though that thread is archived, and asks for both at once", async () => {
  const hold = vi.spyOn(sessionStore, "hold").mockImplementation(() => () => {});
  const { open } = mount([project("alpha", "/src", 1), project("beta", "/src", 2)], { alpha: plan("alpha", "old"), beta: plan("beta", "new") });
  fireEvent.click(await screen.findByRole("button", { name: "Open the plan" }));
  expect(hold).toHaveBeenCalledWith(["old", "new"]);
  expect(open).toHaveBeenCalledWith("new");
});
