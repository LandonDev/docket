// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectList, WorkspaceProject } from "@shared/work/workspaceProjects";
import { workspaceIdentity } from "../../identity";
import { listed, putProjects } from "../projects/store";
import { ProjectSheet } from "./ProjectSheet";

// A flipped workspace's project sheet (docs/agents/new-shape-handoff.md): its repo or none, its ship steps, and the
// Edit that only his press saves.

const may = vi.hoisted(() => ({ value: true }));
vi.mock("../../../lib/linkMay", async real => ({ ...await real<object>(), useLinkMay: () => may.value }));
const saved = vi.hoisted(() => vi.fn());
const asked = vi.hoisted(() => vi.fn());
vi.mock("../projects/store", async real => ({ ...await real<object>(), setSteps: saved, readProjects: asked }));
// "Add a step…" as a plain select, so a test picks Shell command without the lazy popup.
vi.mock("../../../components/choice-select", async real => ({
  ...await real<object>(),
  ChoiceSelect: ({ label, options, onChange }: { label: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) => (
    <select aria-label={label} onChange={e => onChange(e.target.value)}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ),
}));

const base = { primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]) };
const space = (id: string, extra = {}) => ({ id, name: id.toUpperCase(), path: "/" + id, environmentId: "box", createdAt: 1, git: true, ...extra });
const identity = workspaceIdentity({
  ...base,
  workspaces: [space("job", { kind: "work", sector: "lab", name: "Lab", git: false }), space("web")] as Parameters<typeof workspaceIdentity>[0]["workspaces"],
  links: [{ id: "web", workHost: "box", workWorkspaceId: "job", workName: "Lab", workSector: "lab", codeHost: "box", codeWorkspaceId: "web", codeLinkId: null, codeName: "WEB", madeAt: 1 }],
});
const job = identity.tabs.find(tab => tab.key === "job:lab")!.job!;
const made = (extra: Partial<WorkspaceProject> = {}): WorkspaceProject =>
  ({ id: "launch", name: "Launch", lifeosProjectId: null, homeLinkId: "local:box:web", branch: null, state: "active", steps: [], rules: "", updatedAt: 1, members: [], threads: 0, pending: [], ...extra });
const list = (project: WorkspaceProject): ProjectList =>
  ({ sector: "lab", host: "box", revision: "r1", looseThreads: 0, projects: [project], repos: [{ homeLinkId: "local:box:web", name: "WEB", workspaceId: "web" }] });
const steps = [{ id: "gate", kind: "gate" as const, name: "Gate" }, { id: "smoke", kind: "shell" as const, name: "Smoke", run: "bun run smoke" }];
const close = vi.fn();
const mount = () => render(<ProjectSheet job={job} projectId="launch" identity={identity} close={close} />);
const sheet = () => screen.getByRole("dialog", { name: "Launch" });

beforeEach(() => { may.value = true; });
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

it("draws bones until the project list is read", () => {
  render(<ProjectSheet job={{ ...job, key: "job:unread" }} projectId="launch" identity={identity} close={close} />);
  expect(screen.getByRole("dialog").querySelector("[data-bones]") ?? screen.getByLabelText("Loading the project")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});

it("shows the project's repo and its steps, a shell step by its command", () => {
  putProjects("job:lab", list(made({ steps })));
  mount();
  expect(sheet().querySelector("[data-project-repo]")?.textContent).toBe("WEB");
  const rows = [...sheet().querySelectorAll("[data-project-step]")];
  expect(rows.map(row => row.querySelector(".truncate")?.textContent)).toEqual(["Gate", "Smoke"]);
  expect(rows[1].querySelector(".font-mono")?.textContent).toBe("bun run smoke");
});

it("says None for a project with no repo and no steps", () => {
  putProjects("job:lab", list(made({ homeLinkId: null })));
  mount();
  expect(sheet().querySelector("[data-project-repo]")?.textContent).toBe("None");
  expect(sheet().querySelectorAll("[data-project-step]")).toHaveLength(0);
  expect(screen.getAllByText("None")).toHaveLength(2);
});

it("offers no Edit where this computer may not set steps", () => {
  may.value = false;
  putProjects("job:lab", list(made({ steps })));
  mount();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});

it("closes when a later read drops the project", () => {
  putProjects("job:lab", list(made()));
  mount();
  putProjects("job:lab", { ...list(made()), projects: [] });
  return waitFor(() => expect(close).toHaveBeenCalled());
});

it("saves edited steps by his press, and keeps the editor open with the reason when the home refuses", async () => {
  putProjects("job:lab", list(made({ steps })));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const editor = await screen.findByRole("dialog", { name: "Ship steps" });
  const save = () => screen.getByRole("button", { name: "Save" });
  expect(save().hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Remove Smoke" }));
  expect(save().hasAttribute("disabled")).toBe(false);
  saved.mockRejectedValueOnce(new Error("conflict: the list moved on"));
  fireEvent.click(save());
  expect(await screen.findByText(/the list moved on/)).toBeTruthy();
  expect(editor.isConnected).toBe(true);
  saved.mockResolvedValueOnce(undefined);
  fireEvent.click(save());
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ship steps" })).toBeNull());
  expect(saved).toHaveBeenLastCalledWith(job, "r1", "launch", [steps[0]]);
});

it("says a failed read failed, with no bones, and Retry reads again", () => {
  const failed = { ...job, key: "job:failed" };
  Object.assign(listed(failed.key), { list: null, state: "failed" });
  render(<ProjectSheet job={failed} projectId="launch" identity={identity} close={close} />);
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelector("[data-bones]")).toBeNull();
  expect(dialog.querySelector("[data-project-failed]")?.textContent).toContain("did not load");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(asked).toHaveBeenCalledWith(failed);
});

it("holds Save while a shell step is drafted, and Enter in its Command adds it", async () => {
  putProjects("job:lab", list(made({ steps })));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const editor = await screen.findByRole("dialog", { name: "Ship steps" });
  fireEvent.click(screen.getByRole("button", { name: "Remove Smoke" }));
  fireEvent.change(screen.getByLabelText("Add a step"), { target: { value: "shell" } });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Lint" } });
  fireEvent.change(screen.getByLabelText("Command"), { target: { value: "bun run lint" } });
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  fireEvent.submit(editor.querySelector("form")!);
  expect(saved).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText("Command"), { key: "Enter" });
  expect(saved).not.toHaveBeenCalled();
  expect(editor.isConnected).toBe(true);
  expect(editor.querySelector("[data-shell-draft]")).toBeNull();
  expect([...editor.querySelectorAll("[data-rule-step]")].map(row => row.getAttribute("data-rule-step"))).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
});
