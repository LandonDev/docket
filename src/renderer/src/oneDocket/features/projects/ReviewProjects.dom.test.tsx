// @vitest-environment jsdom
import type { ProjectEdit, ProjectList, ProjectMember, ProjectProposal, WorkspaceProject } from "@shared/work/workspaceProjects";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { markdownBodyReady } from "../../../surfaces/markdownBody";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import type { ReviewCalls } from "./ReviewProjects";

// The sheet loads once the setup's own markdown load is done: imported beside it, the two chains met in
// lib/tcserver/projects.ts and the module runner waited on itself with no test running.
let ReviewProjects: typeof import("./ReviewProjects").ReviewProjects;
beforeAll(async () => {
  await markdownBodyReady();
  ({ ReviewProjects } = await import("./ReviewProjects"));
});
afterEach(cleanup);

const job = { kind: "job", key: "job:atlas", label: "Atlas", copies: [], home: null } as unknown as JobGroup;
// No repo is known to this window, so no row draws a mark (and none asks a store).
const identity = { groups: new Map(), moves: new Map(), groupFor: () => undefined, wireHost: (host: string) => host } as unknown as WorkspaceIdentity;

const member = (name: string, kind: ProjectMember["kind"] = "code", extra: Partial<ProjectMember> = {}): ProjectMember => ({
  kind, ref: `${kind}-${name}`, name, rowId: null, homeLinkId: kind === "code" ? "wl_maps" : null, branch: kind === "code" ? "main" : null,
  mode: null, threads: 2, lastUsed: null, archived: false, ...extra,
});
const project = (name: string, members: ProjectMember[], partial: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: name.toLowerCase(), name, lifeosProjectId: null, homeLinkId: "wl_maps", branch: "main", state: "active", steps: [], rules: "",
  updatedAt: 0, members, threads: members.length * 2, pending: [], ...partial,
});
const PROJECTS = [
  project("Maps", [member("Maps"), member("Maps 2", "code", { undo: { id: "spring", name: "Spring maps" } }), member("Spring atlas", "lifeos")]),
  project("Print", [member("Print")]),
  project("Weather", [member("Weather", "lifeos")], { pending: ["repo"] }),
];
const base: ProjectProposal = {
  sector: "atlas", host: "box", revision: "r0", savedRevision: "s0", lifeosUnavailable: false, looseThreads: 0, projects: PROJECTS,
  repos: [{ homeLinkId: "wl_maps", name: "Maps repo", workspaceId: "maps" }],
  earlier: [{ ...member("Old index"), reason: "archived" }],
  toCreate: [{ projectId: "print", name: "Print" }],
};

/** A host that knows two edits: a rename and an archive. Each answer carries its own revision. */
function host(over: Partial<ReviewCalls> = {}) {
  let asked = 0;
  const propose = vi.fn(async (_job: JobGroup, review: { edits: ProjectEdit[] }): Promise<ProjectProposal> => ({
    ...base,
    revision: `r${++asked}`,
    projects: review.edits.reduce<WorkspaceProject[]>((projects, edit) => projects.map(each => each.id !== edit.projectId ? each
      : edit.op === "rename" ? { ...each, name: edit.name }
      : edit.op === "archive" ? { ...each, state: edit.archived ? "archived" as const : "active" as const }
      : each), base.projects),
  }));
  const apply = vi.fn(async (): Promise<ProjectList> => ({ ...base, revision: "saved" }));
  const edit = vi.fn(async (): Promise<ProjectList> => ({ ...base, revision: "s1" }));
  return { propose, apply, edit, ...over };
}

function mount(calls: ReviewCalls, props: Partial<Parameters<typeof ReviewProjects>[0]> = {}) {
  const onClose = vi.fn();
  render(<ReviewProjects job={job} label="Atlas" identity={identity} savedIds={[]} mayApply onClose={onClose} calls={calls} {...props} />);
  return { onClose };
}

async function menuRow(projectName: string, row: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${projectName}` }));
  return screen.findByRole("menuitem", { name: row });
}

async function rename(from: string, to: string) {
  fireEvent.click(await menuRow(from, "Rename…"));
  const dialog = await screen.findByRole("dialog", { name: "Rename project" });
  fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: to } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
  return dialog;
}

/** A Base UI checkbox that takes no press. */
const isHeld = (box: HTMLElement) => box.getAttribute("aria-disabled") === "true" || box.hasAttribute("data-disabled");

const footer = () => document.querySelector<HTMLElement>("[data-review-projects] > [data-slot=dialog-footer]")!;

it("opens on the host's preview with no edits and draws it", async () => {
  const calls = host();
  mount(calls);
  expect(await screen.findByText("Maps")).toBeTruthy();
  expect(calls.propose).toHaveBeenCalledTimes(1);
  // No look-back is sent: the host's own default (60 days) holds.
  expect(calls.propose).toHaveBeenLastCalledWith(job, { edits: [] });
  const maps = document.querySelector<HTMLElement>("[data-project=maps]")!;
  expect(within(maps).getByText("Maps repo, main")).toBeTruthy();
  expect(within(maps).getByText("From Maps 2 and Spring atlas in LifeOS")).toBeTruthy();
  // The count is a number under the list's one Threads label; a reader hears "6 threads".
  const count = maps.querySelector<HTMLElement>(".tabular-nums")!;
  expect(count.textContent).toBe("6 threads");
  expect(count.querySelector(".sr-only")?.textContent).toBe(" threads");
  expect(count.firstChild?.textContent).toBe("6");
  expect(within(screen.getByRole("region", { name: "Projects" })).getByText("Threads")).toBeTruthy();
  expect(within(document.querySelector<HTMLElement>("[data-project=weather]")!).getByText("Still being made")).toBeTruthy();
  // What Apply makes in LifeOS is marked on its own row, in the count's column, with no list of its own.
  expect(within(document.querySelector<HTMLElement>("[data-project=print]")!).getByText("New in LifeOS")).toBeTruthy();
  expect(within(maps).queryByText("New in LifeOS")).toBeNull();
  expect(screen.queryByRole("region", { name: "New in LifeOS on Apply" })).toBeNull();
  expect(within(screen.getByRole("region", { name: "Earlier" })).getByText("Archived")).toBeTruthy();
  expect(within(footer()).getByRole("button", { name: "Apply" })).toBeTruthy();
  expect(within(footer()).queryByRole("button", { name: /^Undo/ })).toBeNull();
});

it("previews again with the edits so far after each edit", async () => {
  const calls = host();
  mount(calls);
  await rename("Maps", "Spring maps");
  expect(await screen.findByText("Spring maps")).toBeTruthy();
  expect(calls.propose).toHaveBeenLastCalledWith(job, { edits: [{ op: "rename", projectId: "maps", name: "Spring maps" }] });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename project" })).toBeNull());
  // Archive has no dialog: it is staged at once.
  fireEvent.click(await menuRow("Print", "Archive"));
  await waitFor(() => expect(calls.propose).toHaveBeenCalledTimes(3));
  expect(calls.propose).toHaveBeenLastCalledWith(job, {
    edits: [{ op: "rename", projectId: "maps", name: "Spring maps" }, { op: "archive", projectId: "print", archived: true }],
  });
  expect(await within(document.querySelector<HTMLElement>("[data-project=print]")!).findByText("Archived")).toBeTruthy();
  expect(calls.apply).not.toHaveBeenCalled();
});

it("keeps a dialog open on a preview the host refuses, and stages nothing", async () => {
  const calls = host();
  mount(calls);
  await screen.findByText("Maps");
  calls.propose.mockRejectedValueOnce(new Error("A project needs a name of its own."));
  const dialog = await rename("Maps", "Print");
  expect(await within(dialog).findByText("A project needs a name of its own.")).toBeTruthy();
  expect(within(footer()).queryByRole("button", { name: /^Undo/ })).toBeNull();
  // His words stand; the next press stages them.
  fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
  await waitFor(() => expect(within(footer()).getByRole("button", { name: "Undo rename" })).toBeTruthy());
});

it("applies the edits with the preview's revision, then clears them and shows the saved list", async () => {
  const calls = host();
  mount(calls);
  await rename("Maps", "Spring maps");
  await screen.findByText("Spring maps");
  fireEvent.click(within(footer()).getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(calls.apply).toHaveBeenCalledWith(job, { edits: [{ op: "rename", projectId: "maps", name: "Spring maps" }] }, "r2"));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, { edits: [] }));
  await waitFor(() => expect(within(footer()).queryByRole("button", { name: /^Undo/ })).toBeNull());
});

it("ends in Done alone once nothing is left to apply", async () => {
  const calls = host({ propose: vi.fn(async () => ({ ...base, toCreate: [] })) });
  mount(calls, { savedIds: PROJECTS.map(each => each.id) });
  await screen.findByText("Maps");
  expect(within(footer()).getByRole("button", { name: "Done" })).toBeTruthy();
  expect(within(footer()).queryByRole("button", { name: "Apply" })).toBeNull();
  expect(within(footer()).queryByRole("button", { name: "Cancel" })).toBeNull();
  // Still the same sheet: the saved list is edited the same way.
  expect(screen.getByRole("button", { name: "Edit Maps" })).toBeTruthy();
});

it("previews again and keeps his edits when the list changed under an Apply", async () => {
  const calls = host({ apply: vi.fn(async () => { throw new Error("The project list changed. Review it again before applying."); }) });
  mount(calls);
  await rename("Maps", "Spring maps");
  await screen.findByText("Spring maps");
  fireEvent.click(within(footer()).getByRole("button", { name: "Apply" }));
  expect(await screen.findByText("The project list changed. Review it again before applying.")).toBeTruthy();
  await waitFor(() => expect(calls.propose).toHaveBeenCalledTimes(3));
  const edits = [{ op: "rename", projectId: "maps", name: "Spring maps" }];
  expect(calls.propose).toHaveBeenLastCalledWith(job, { edits });
  // The next Apply carries the new preview's revision.
  await waitFor(() => expect(within(footer()).getByRole("button", { name: "Apply" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(within(footer()).getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(calls.apply).toHaveBeenLastCalledWith(job, { edits }, "r3"));
});

it("Undo drops the last edit and previews again", async () => {
  const calls = host();
  mount(calls);
  await rename("Maps", "Spring maps");
  await screen.findByText("Spring maps");
  // Undo names what it takes back.
  fireEvent.click(within(footer()).getByRole("button", { name: "Undo rename" }));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, { edits: [] }));
  expect(await screen.findByText("Maps")).toBeTruthy();
  await waitFor(() => expect(within(footer()).queryByRole("button", { name: /^Undo/ })).toBeNull());
});

it("asks once before closing over staged edits, and closes at once with none", async () => {
  const calls = host();
  const { onClose } = mount(calls);
  await rename("Maps", "Spring maps");
  await screen.findByText("Spring maps");
  fireEvent.click(within(footer()).getByRole("button", { name: "Cancel" }));
  const confirm = await screen.findByRole("alertdialog", { name: "Discard changes?" });
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(within(footer()).getByRole("button", { name: "Cancel" }));
  fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(calls.apply).not.toHaveBeenCalled();

  cleanup();
  const plain = mount(host());
  await screen.findByText("Maps");
  fireEvent.click(within(footer()).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(plain.onClose).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("only reads where the window may not apply", async () => {
  mount(host(), { mayApply: false });
  await screen.findByText("Maps");
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  expect(within(footer()).getByRole("button", { name: "Done" })).toBeTruthy();
  expect(within(footer()).queryByRole("button", { name: "Apply" })).toBeNull();
});

it("says a failed first preview in the host's words, and Retry asks again", async () => {
  const calls = host();
  calls.propose.mockRejectedValueOnce(new Error("not connected"));
  mount(calls);
  expect(await screen.findByText("Atlas is not connected. Try again once it is back.")).toBeTruthy();
  // Nothing was read: Close alone, no Apply to hold.
  expect(within(footer()).getAllByRole("button").map(button => button.textContent)).toEqual(["Close"]);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Maps")).toBeTruthy();
  expect(screen.queryByText(/not connected/)).toBeNull();
});

it("moves out the ticked members under the first one's name, never all of them", async () => {
  // A Maps with no member from a merge, so every box can be ticked.
  const plain = { ...base, projects: base.projects.map(each => ({ ...each, members: each.members.map(({ undo: _undo, ...rest }) => rest) })) };
  const calls = host({ propose: vi.fn(async () => plain) });
  mount(calls);
  fireEvent.click(await menuRow("Maps", "Move out…"));
  const dialog = await screen.findByRole("dialog", { name: "Move out" });
  const verb = within(dialog).getByRole("button", { name: "Move out" });
  const name = within(dialog).getByLabelText("New project name") as HTMLInputElement;
  expect(verb.hasAttribute("disabled")).toBe(true);
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Spring atlas/ }));
  expect(name.value).toBe("Spring atlas");
  // The first ticked in the list's order leads.
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Maps\s*Maps repo/ }));
  expect(name.value).toBe("Maps");
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Maps 2/ }));
  expect(verb.hasAttribute("disabled")).toBe(true);
  expect(within(dialog).getByText("Leave at least one in Maps.")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Maps 2/ }));
  fireEvent.change(name, { target: { value: "Atlas maps" } });
  fireEvent.click(verb);
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, {
    edits: [{ op: "moveOut", projectId: "maps", member: { kind: "code", ref: "code-Maps" }, with: [{ kind: "lifeos", ref: "lifeos-Spring atlas" }], name: "Atlas maps" }],
  }));
});

it("holds a merged member while plain members are ticked, saying why", async () => {
  const calls = host();
  mount(calls);
  fireEvent.click(await menuRow("Maps", "Move out…"));
  const dialog = await screen.findByRole("dialog", { name: "Move out" });
  const merged = within(dialog).getByRole("checkbox", { name: /Maps 2/ });
  expect(isHeld(merged)).toBe(false);
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Spring atlas/ }));
  expect(isHeld(merged)).toBe(true);
  expect(within(dialog).getByText("Maps 2 moves alone, to restore Spring maps.")).toBeTruthy();
  // A press on the held box ticks nothing: what moves is what he can see ticked.
  fireEvent.click(merged);
  expect(merged.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(within(dialog).getByRole("button", { name: "Move out" }));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, {
    edits: [{ op: "moveOut", projectId: "maps", member: { kind: "lifeos", ref: "lifeos-Spring atlas" }, name: "Spring atlas" }],
  }));
});

it("merges into the project he picks and sets a home branch", async () => {
  const calls = host();
  mount(calls);
  fireEvent.click(await menuRow("Maps", "Merge into…"));
  const merge = await screen.findByRole("dialog", { name: "Merge project" });
  // Itself and a project still being made are no targets.
  expect(within(merge).getAllByRole("radio")).toHaveLength(1);
  fireEvent.click(within(merge).getByRole("radio", { name: "Print" }));
  fireEvent.click(within(merge).getByRole("button", { name: "Merge" }));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, { edits: [{ op: "merge", projectId: "maps", into: "print" }] }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Merge project" })).toBeNull());

  fireEvent.click(await menuRow("Print", "Home repo…"));
  const home = await screen.findByRole("dialog", { name: "Home repo" });
  expect(within(home).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(within(home).getByLabelText("Branch"), { target: { value: "" } });
  fireEvent.click(within(home).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, {
    edits: [{ op: "merge", projectId: "maps", into: "print" }, { op: "setHome", projectId: "print", homeLinkId: "wl_maps", branch: null }],
  }));
});

it("checks a project still being made again, and stops it on the saved list after a confirm", async () => {
  const calls = host();
  mount(calls);
  await rename("Maps", "Spring maps");
  await screen.findByText("Spring maps");
  // A project still being made takes none of the edits.
  fireEvent.click(await screen.findByRole("button", { name: "Edit Weather" }));
  expect(screen.queryByRole("menuitem", { name: "Rename…" })).toBeNull();
  fireEvent.click(await screen.findByRole("menuitem", { name: "Check again" }));
  await waitFor(() => expect(calls.propose).toHaveBeenCalledTimes(3));
  const edits = [{ op: "rename", projectId: "maps", name: "Spring maps" }];
  expect(calls.propose).toHaveBeenLastCalledWith(job, { edits });

  fireEvent.click(await menuRow("Weather", "Stop making it…"));
  const confirm = await screen.findByRole("alertdialog", { name: "Stop making Weather?" });
  expect(within(confirm).getByText("Docket keeps anything already made.")).toBeTruthy();
  fireEvent.click(within(confirm).getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(calls.edit).toHaveBeenCalledWith(job, "s0", { op: "archive", projectId: "weather", archived: true }));
  // Then the list as it stands, his staged edits kept.
  await waitFor(() => expect(calls.propose).toHaveBeenCalledTimes(4));
  expect(calls.propose).toHaveBeenLastCalledWith(job, { edits });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(calls.apply).not.toHaveBeenCalled();
});

it("says a refused Stop in the confirm and writes nothing more", async () => {
  const calls = host({ edit: vi.fn(async () => { throw new Error("The project list changed. Review it again before applying."); }) });
  mount(calls);
  fireEvent.click(await menuRow("Weather", "Stop making it…"));
  const confirm = await screen.findByRole("alertdialog", { name: "Stop making Weather?" });
  fireEvent.click(within(confirm).getByRole("button", { name: "Stop" }));
  expect(await within(confirm).findByText("The project list changed. Review it again before applying.")).toBeTruthy();
  expect(calls.propose).toHaveBeenCalledTimes(1);
});

it("holds Apply on a preview LifeOS did not answer, with the reason and a Retry", async () => {
  const calls = host();
  const partial = calls.propose.getMockImplementation()!;
  calls.propose.mockImplementationOnce(async (j, review) => ({ ...(await partial(j, review)), lifeosUnavailable: true }));
  mount(calls, { savedIds: PROJECTS.map(each => each.id) });
  expect(await screen.findByText("Maps")).toBeTruthy();
  expect(within(footer()).getByText("LifeOS isn't answering.")).toBeTruthy();
  // Never Done on a partial list, even with every project saved: Apply stays, held.
  expect(within(footer()).getByRole("button", { name: "Apply" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(within(footer()).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(calls.propose).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(within(footer()).queryByText(/LifeOS isn't answering/)).toBeNull());
  expect(within(footer()).getByRole("button", { name: "Apply" }).hasAttribute("disabled")).toBe(false);
});

it("restores the project a merged member came from in place of naming a new one", async () => {
  const calls = host();
  mount(calls);
  fireEvent.click(await menuRow("Maps", "Move out…"));
  const dialog = await screen.findByRole("dialog", { name: "Move out" });
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Maps 2/ }));
  expect(within(dialog).getByText("Restores Spring maps")).toBeTruthy();
  expect(within(dialog).queryByLabelText("New project name")).toBeNull();
  // A restore is a choice of its own: every other box is held, and the line says why.
  for (const other of [/^Maps\s*Maps repo/, /Spring atlas/]) expect(isHeld(within(dialog).getByRole("checkbox", { name: other }))).toBe(true);
  expect(within(dialog).getByText("Maps 2 moves alone.")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Move out" }));
  await waitFor(() => expect(calls.propose).toHaveBeenLastCalledWith(job, {
    edits: [{ op: "moveOut", projectId: "maps", member: { kind: "code", ref: "code-Maps 2" } }],
  }));
});

it("dims the sheet behind an edit dialog with the kit's scrim, and lifts it on close", async () => {
  mount(host());
  fireEvent.click(await menuRow("Maps", "Rename…"));
  const dialog = await screen.findByRole("dialog", { name: "Rename project" });
  const scrim = document.querySelector<HTMLElement>("[data-review-scrim]");
  expect(scrim?.getAttribute("data-slot")).toBe("dialog-overlay");
  // Under the dialog, over the sheet.
  expect(scrim!.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename project" })).toBeNull());
  expect(document.querySelector("[data-review-scrim]")).toBeNull();
});

it("marks a LifeOS project with no row of its own on a plain row", async () => {
  const calls = host({ propose: vi.fn(async () => ({ ...base, toCreate: [...base.toCreate, { projectId: "ghost", name: "Harbour walk" }] })) });
  mount(calls);
  const row = (await screen.findByText("Harbour walk")).closest<HTMLElement>("[data-project=ghost]")!;
  expect(within(row).getByText("Harbour walk")).toBeTruthy();
  expect(within(row).getByText("New in LifeOS")).toBeTruthy();
  expect(within(row).queryByRole("button")).toBeNull();
});
