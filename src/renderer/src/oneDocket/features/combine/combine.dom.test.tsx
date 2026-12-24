// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { registry, IDLE_STATUS } from "../../../lib/connection";
import { FakeTransport, HELLO } from "../../../lib/connection/testing";
import type { GroupInput } from "../../identity";
import { AddToJobItem, CodeSection, useWorkspaceLinks, type WorkspaceLinks } from "./index";
import { AddDialog } from "./AddDialog";
import { createWorkspace } from "../../../lib/tcserver/projects";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { Button } from "../../../components/ui/button";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
vi.mock("../../../lib/tcserver/projects", async (real) => ({ ...await real<object>(), createWorkspace: vi.fn() }));
// The page at /ui: its host's folders, in a dialog of the app's own.
const web = vi.hoisted(() => ({ on: false }));
vi.mock("../../../lib/nativeWeb", async (real) => ({ ...await real<object>(), isWebMode: () => web.on }));
vi.mock("../../../chrome/RemoteFolderDialog", async () => {
  const { Modal } = await import("../../../chrome/Modal");
  const { Button } = await import("../../../components/ui/button");
  return {
    RemoteFolderDialog: ({ environmentId, title, onClose, onPick }: { environmentId: string; title: string; onClose(): void; onPick(path: string): void }) => (
      <Modal title={`${title} on ${environmentId}`} onClose={onClose}>
        <Button onClick={() => onPick("/srv/tools")}>Use this folder</Button>
      </Modal>
    ),
  };
});
const go = vi.fn();
const job = { id: "campus", environmentId: "box", name: "Campus", path: "/job", kind: "work", sector: "campus", git: false, createdAt: 1 } as const;
const code = { id: "site", environmentId: "box", name: "Site", linkId: "wl_site", path: "/site", git: true, createdAt: 2 };
const input: GroupInput = {
  primary: "local", box: "box", ownOrder: [], workOn: new Set(["local", "box"]), reachable: new Set(["local", "box"]),
  hostIds: new Map([["local", "env_mac"]]),
  workspaces: [job, code, { ...job, id: "other", environmentId: "local" }, { ...code, id: "copy", environmentId: "local" }],
};
const grant: WorkspaceLink = {
  id: "link", madeAt: 2, workHost: "box", workWorkspaceId: job.id, workSector: job.sector, workName: job.name,
  codeHost: "box", codeWorkspaceId: code.id, codeLinkId: code.linkId, codeName: code.name,
};
function connect(id: string) {
  const link = registry.add({ id, name: id, routes: [], credentialRef: null }, { paused: true });
  const transport = new FakeTransport("ws://test", "local");
  transport.answerHello();
  link.setSession(transport.asTransport());
  return transport;
}
function Window({ data = input }: { data?: GroupInput }) {
  const model = useWorkspaceLinks(data);
  return (
    <>
      <output data-testid="tabs">{model.identity.tabs.map((tab) => tab.key).join(",")}</output>
      <CodeSection model={model} onAdded={go} jobKey="job:campus" />
      <AddToJobItem model={model} onAdded={go} codeKey="code:wl_site" rows={[{ kind: "item", id: "delete", label: "Remove workspace…", danger: true }]} label="Site menu" onPick={() => {}}
        trigger={<Button>Site menu</Button>} />
    </>
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  web.on = false;
  for (const key of Object.keys(localStorage)) if (key.startsWith("docket.oneDocket.links.v1.")) localStorage.removeItem(key);
  vi.clearAllMocks();
  for (const env of registry.environments()) registry.remove(env.id);
});
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const tabs = () => screen.getByTestId("tabs").textContent;
async function reply(box: FakeTransport, links: WorkspaceLink[], linked?: boolean) {
  const request = box.requests.shift()!;
  expect(request.method).toBe(linked === undefined ? "work.links.list" : "work.links.set");
  expect(request.params).toEqual(linked === undefined ? {} : {
    workWorkspaceId: job.id, code: { host: "box", workspaceId: code.id, linkId: code.linkId, name: code.name }, linked,
  });
  await act(async () => request.resolve({ links }));
}
async function add(box: FakeTransport, side: "job" | "code") {
  if (side === "job") click("Add repo…");
  else {
    click("Site menu");
    const add = await screen.findByRole("menuitem", { name: "Add to a project…" });
    expect(screen.getAllByRole("menuitem").at(-1)?.textContent).toContain("Remove workspace");
    fireEvent.click(add);
  }
  const role = side === "job" ? "checkbox" : "radio";
  const choice = await screen.findByRole(role, { name: side === "job" ? "Site" : "Campus" });
  expect(screen.getAllByRole(role)).toHaveLength(1);
  expect(button("Add").hasAttribute("disabled")).toBe(true);
  fireEvent.click(choice);
  expect(screen.getByRole("dialog", { name: side === "job" ? "Add repos to Campus" : "Add Site to a project" })).toBeTruthy();
  expect(screen.getByText("Threads in Campus will work in Site.")).toBeTruthy();
  expect(box.pendingMethods()).toEqual([]);
  click("Add");
  expect(box.pendingMethods()).toEqual(["work.links.set"]);
  await reply(box, [grant], true);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(tabs()).toBe("job:campus");
  expect(go).toHaveBeenLastCalledWith("job:campus", "code:wl_site");
}
it("adds from either side, folds, undoes and removes on the home alone", async () => {
  const local = connect("local");
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  expect(tabs()).toBe("code:wl_site,job:campus");
  await add(box, "job");
  // The Code section names each repo beside its own mark.
  expect(document.querySelector('section[aria-label="Projects"] [data-project-mark="code:wl_site"]')).not.toBeNull();
  expect(toast.mock.calls[0][0]).toBe("Added Site to Campus");
  toast.mock.calls[0][1].action.onClick();
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
  await add(box, "code");
  click("Remove Site");
  expect(box.pendingMethods()).toEqual([]);
  click("Remove");
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(go).toHaveBeenCalledTimes(2);
  expect([...local.requests, ...box.requests]).toEqual([]);
});
it("a replacement push wins over a delayed list and ignores copies from another home", async () => {
  const box = connect("box");
  render(<Window />);
  act(() => box.deliver({ push: "work.links", links: [grant] }));
  await reply(box, []);
  expect(tabs()).toBe("job:campus");
  act(() => box.deliver({ push: "work.links", links: [{ ...grant, workHost: "env_mac", workWorkspaceId: "other" }] }));
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(box.requests).toEqual([]);
});
it("does not undo a later replacement grant", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  await add(box, "job");
  act(() => box.deliver({ push: "work.links", links: [{ ...grant, id: "replacement" }] }));
  await act(async () => toast.mock.calls[0][1].action.onClick());
  expect(toast.error).toHaveBeenCalled();
  expect(box.requests).toEqual([]);
});
it("retries a failed list, then shows a refused press without changing tabs", async () => {
  const box = connect("box");
  render(<Window />);
  expect(screen.queryByText("Add repo…")).toBeNull();
  await act(async () => box.requests.shift()!.reject(new Error("offline")));
  expect(screen.queryByText("Add repo…")).toBeNull();
  click("Retry");
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  click("Add");
  await act(async () => box.requests.shift()!.reject(new Error("refused: access changed.")));
  expect(screen.getByText("Access changed.")).toBeTruthy();
  expect(go).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  expect(tabs()).toBe("code:wl_site,job:campus");
});
it("keeps an unreachable job visible and retries without a picker or a write", () => {
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  render(<Window data={{ ...input, reachable: new Set() }} />);
  expect(screen.getByText("Campus is out of reach.")).toBeTruthy();
  expect(screen.queryByText("Add repo…")).toBeNull();
  click("Retry");
  expect(retry.mock.calls).toEqual([["box"], ["local"]]);
});
it("describes read-only access on the repo list without a visible message or edit controls", async () => {
  const box = connect("box");
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { ...IDLE_STATUS, lastHello: { ...HELLO, key: "read", caps: ["read"] } }]]));
  render(<Window />);
  await reply(box, [grant]);
  expect(screen.queryByText("Add repo…")).toBeNull();
  expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  const section = within(screen.getByRole("region", { name: "Projects" }));
  const description = "You can only view repos in Campus.";
  expect(section.queryByText(description)).toBeNull();
  const list = section.getByRole("list");
  expect(list.getAttribute("aria-description")).toBe(description);
  expect(within(list).getByRole("listitem").textContent).toBe("Site");
});

it("keeps one list per home and preserves a second job when removing the first", async () => {
  const box = connect("box");
  const other = { ...job, id: "studio", sector: "studio", name: "Studio" };
  const second = { ...grant, id: "second", workWorkspaceId: other.id, workSector: other.sector, workName: other.name };
  render(<Window data={{ ...input, workspaces: [...input.workspaces, other] }} />);
  expect(box.pendingMethods()).toEqual(["work.links.list"]);
  await reply(box, [grant, second]);
  click("Remove Site");
  click("Remove");
  await reply(box, [second], false);
  expect(tabs()).toBe("job:campus,job:studio");
  expect(box.requests).toEqual([]);
});

it("uses the wire id of code away from the job and removes the saved pair after a home copy appears", async () => {
  const box = connect("box");
  const local = connect("local");
  const view = render(<Window data={{ ...input, workspaces: input.workspaces.filter((w) => w !== code) }} />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  click("Add");
  const remote = { ...grant, codeHost: "env_mac", codeWorkspaceId: "copy" };
  const params = { workWorkspaceId: job.id, code: { host: "env_mac", workspaceId: "copy", linkId: code.linkId, name: code.name } };
  const request = box.requests.shift()!;
  expect(request).toMatchObject({ method: "work.links.set", params: { ...params, linked: true } });
  await act(async () => request.resolve({ links: [remote] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  view.rerender(<Window />);
  click("Remove Site");
  click("Remove");
  const remove = box.requests.shift()!;
  expect(remove).toMatchObject({ method: "work.links.set", params: { ...params, linked: false } });
  await act(async () => remove.resolve({ links: [] }));
  expect([...box.requests, ...local.requests]).toEqual([]);
});

it.each([[], [{ ...grant, id: "another-grant" }]].map((links) => ({ links })))("keeps newer pushes ahead of an Add reply ($links)", async ({ links }) => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  click("Add");
  act(() => box.deliver({ push: "work.links", links }));
  await reply(box, [grant], true);
  expect(tabs()).toBe(links.length ? "job:campus" : "code:wl_site,job:campus");
  expect(go).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

// Before the linker stamps both copies the saved pairs can be distinct.
const oldCopy: WorkspaceLink = {
  ...grant, id: "old", madeAt: 1, codeHost: "env_mac", codeWorkspaceId: "copy", codeLinkId: null,
};
it("undoes the saved grant even when another row now leads its repo group", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  await add(box, "job");
  act(() => box.deliver({ push: "work.links", links: [oldCopy, grant] }));
  toast.mock.calls[0][1].action.onClick();
  await reply(box, [oldCopy], false);
  expect(tabs()).toBe("job:campus");
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast).toHaveBeenLastCalledWith("Site is still in Campus.");
  expect(box.requests).toEqual([]);
});

async function removeOldCopy(box: FakeTransport, remaining: WorkspaceLink[]) {
  expect(box.pendingMethods()).toEqual(["work.links.set"]);
  const request = box.requests.shift()!;
  expect(request.params).toEqual({
    workWorkspaceId: "campus", linked: false, code: { host: "env_mac", workspaceId: "copy", linkId: null, name: "Site" },
  });
  await act(async () => request.resolve({ links: remaining }));
}

it("removes every pair for the repo at confirmation, one at a time", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy]);
  click("Remove Site");
  act(() => box.deliver({ push: "work.links", links: [oldCopy, grant] }));
  click("Remove");
  await removeOldCopy(box, [grant]);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  expect(box.pendingMethods()).toEqual(["work.links.set"]);
  await reply(box, [], false);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.queryByRole("button", { name: "Remove Site" })).toBeNull();
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(box.requests).toEqual([]);
});

it("retries only the remaining pair after a partial removal", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy, grant]);
  click("Remove Site");
  click("Remove");
  await removeOldCopy(box, [grant]);
  await act(async () => box.requests.shift()!.reject(new Error("refused: access changed.")));
  expect(within(screen.getByRole("alertdialog")).getByText("Couldn’t remove the repo. Try again.")).toBeTruthy();
  expect(box.requests).toEqual([]);
  click("Remove");
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(box.requests).toEqual([]);
});

it("skips a pair that has already gone away during removal", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy, grant]);
  click("Remove Site");
  click("Remove");
  await removeOldCopy(box, []);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(box.requests).toEqual([]);
});

it("removes a grant that arrives during removal without another press", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy]);
  click("Remove Site");
  click("Remove");
  act(() => box.deliver({ push: "work.links", links: [grant] }));
  await removeOldCopy(box, []);
  expect(box.pendingMethods()).toEqual(["work.links.set"]);
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(box.requests).toEqual([]);
});

it("stops after two passes when the link keeps changing", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy]);
  click("Remove Site");
  click("Remove");
  await removeOldCopy(box, [grant]);
  await reply(box, [{ ...oldCopy, id: "new" }], false);
  expect(box.requests).toEqual([]);
  expect(within(screen.getByRole("alertdialog")).getByText("The link changed. Check the list again.")).toBeTruthy();
  click("Remove");
  await removeOldCopy(box, []);
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("names the project if the connection fails partway through removing two pairs", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [oldCopy, grant]);
  click("Remove Site");
  click("Remove");
  await removeOldCopy(box, [grant]);
  await act(async () => box.requests.shift()!.reject(new Error("connection closed")));
  expect(within(screen.getByRole("alertdialog")).getByText("Campus is out of reach.")).toBeTruthy();
  expect(box.requests).toEqual([]);
  click("Remove");
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("keeps the failure inside the Remove confirmation and lets the same press retry", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, [grant]);
  click("Remove Site");
  click("Remove");
  await act(async () => box.requests.shift()!.reject(new Error("refused: access changed.")));
  const dialog = screen.getByRole("alertdialog", { name: "Remove Site from Campus?" });
  expect(within(dialog).getByText("Access changed.")).toBeTruthy();
  expect(tabs()).toBe("job:campus");
  click("Remove");
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("groups two unreachable projects and retries each connection once", async () => {
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  const other = { ...job, id: "studio", name: "Studio", sector: "studio" };
  render(<Window data={{ ...input, workspaces: [...input.workspaces, other], reachable: new Set() }} />);
  click("Site menu");
  fireEvent.click(await screen.findByRole("menuitem", { name: "Add to a project…" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Campus and Studio are out of reach.")).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Retry" }));
  expect(retry.mock.calls).toEqual([["box"], ["local"]]);
});

it("leaves read-only projects out of the repo dialog", async () => {
  const box = connect("box");
  const local = connect("local");
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { ...IDLE_STATUS, lastHello: { ...HELLO, key: "read", caps: ["read"] } }]]));
  const other = { ...job, id: "studio", name: "Studio", sector: "studio", environmentId: "local" };
  render(<Window data={{ ...input, workspaces: [...input.workspaces, other] }} />);
  await reply(box, []);
  await reply(local, []);
  click("Site menu");
  fireEvent.click(await screen.findByRole("menuitem", { name: "Add to a project…" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.queryByText(/Campus/)).toBeNull();
  expect(dialog.getByRole("radio", { name: "Studio" })).toBeTruthy();
});

it.each(["Add", "Undo"])("names the project when %s loses its connection", async (action) => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  if (action === "Add") {
    click("Add repo…");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
    click("Add");
  } else {
    await add(box, "job");
    toast.mock.calls[0][1].action.onClick();
  }
  await act(async () => box.requests.shift()!.reject(new Error("not connected")));
  if (action === "Add") expect(screen.getByText("Campus is out of reach.")).toBeTruthy();
  else expect(toast.error).toHaveBeenCalledWith("Campus is out of reach.");
});

it("keeps the subscription when the same homes arrive in a different order", async () => {
  const box = connect("box");
  const view = render(<Window />);
  await reply(box, []);
  view.rerender(<Window data={{ ...input, workspaces: [...input.workspaces].reverse() }} />);
  expect(box.requests).toEqual([]);
  act(() => box.deliver({ push: "work.links", links: [grant] }));
  expect(tabs()).toBe("job:campus");
});

it("shows a single offline message when the project disconnects during Add", async () => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  click("Add");
  await act(async () => box.drop());
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getAllByText("Campus is out of reach.")).toHaveLength(1);
  expect(dialog.getByRole("button", { name: "Retry" })).toBeTruthy();
});

it("keeps the action and the full repo name in the dialog's accessible title", async () => {
  const box = connect("box");
  const name = "Community outreach and student services website for the university extension program";
  render(<Window data={{ ...input, workspaces: input.workspaces.map((w) => w.linkId ? { ...w, name } : w) }} />);
  await reply(box, []);
  click("Site menu");
  fireEvent.click(await screen.findByRole("menuitem", { name: "Add to a project…" }));
  const dialog = within(await screen.findByRole("dialog", { name: `Add ${name} to a project` }));
  expect(dialog.getByText("to a project")).toBeTruthy();
});

const boxDown = { ...input, reachable: new Set(["local"]) };

function expectOfflineProject() {
  expect(tabs()).toBe("job:campus");
  const section = within(screen.getByRole("region", { name: "Projects" }));
  expect(section.getByText("Site")).toBeTruthy();
  expect(section.getByText("Campus is out of reach.")).toBeTruthy();
  expect(section.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(section.queryByRole("button", { name: /Add repo|Remove/ })).toBeNull();
}

it("keeps the repo in memory through a drop and a failed read without switching to the live copy", async () => {
  const box = connect("box");
  const local = connect("local");
  const retry = vi.spyOn(registry, "retry").mockImplementation(() => {});
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  const view = render(<Window />);
  await reply(box, [grant]);
  act(() => box.drop());
  view.rerender(<Window data={boxDown} />);
  expectOfflineProject();
  click("Retry");
  expect(retry.mock.calls).toEqual([["box"]]);
  expect(local.requests).toEqual([]);

  const back = new FakeTransport("ws://test", "local");
  back.answerHello();
  act(() => registry.link("box")!.setSession(back.asTransport()));
  view.rerender(<Window />);
  expect(tabs()).toBe("job:campus");
  expect(back.pendingMethods()).toEqual(["work.links.list"]);
  await act(async () => back.requests.shift()!.reject(new Error("timed out")));
  expect(tabs()).toBe("job:campus");
  expect(screen.queryByRole("button", { name: /Add repo|Remove/ })).toBeNull();
  click("Retry");
  await reply(back, [grant]);
  expect(button("Remove Site")).toBeTruthy();
  expect(button("Add repo…")).toBeTruthy();
});

it("restores a pushed link on launch before the box registers and clears it after an empty reply", async () => {
  const box = connect("box");
  const first = render(<Window />);
  await reply(box, []);
  act(() => box.deliver({ push: "work.links", links: [grant] }));
  first.unmount();
  registry.remove("box");

  const launch = { ...boxDown, box: null, workOn: new Set(["local"]) };
  const second = render(<Window data={launch} />);
  expectOfflineProject();
  expect(() => click("Retry")).not.toThrow();
  let back!: FakeTransport;
  act(() => { back = connect("box"); });
  second.rerender(<Window />);
  expect(tabs()).toBe("job:campus");
  await reply(back, []);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  second.unmount();
  registry.remove("box");
  render(<Window data={launch} />);
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("keeps a marked stand-in joined when the home copy is absent at launch", async () => {
  const box = connect("box");
  const first = render(<Window />);
  await reply(box, [grant]);
  first.unmount();
  registry.remove("box");
  const workspaces = input.workspaces.filter((w) => w.environmentId === "local")
    .map((w) => w.kind === "work" ? { ...w, home: "box" } : w);
  render(<Window data={{ ...boxDown, workspaces }} />);
  expectOfflineProject();
  expect(() => click("Retry")).not.toThrow();
});

it("ignores corrupt storage and never asks an unlinked computer for a link", () => {
  localStorage.setItem("docket.oneDocket.links.v1.box", "{");
  const linkOf = vi.spyOn(registry, "linkOf");
  render(<Window />);
  click("Retry");
  expect(linkOf).not.toHaveBeenCalled();
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("does not let another home's cached copy restore a removed link", async () => {
  const box = connect("box");
  const local = connect("local");
  const studio = { ...job, environmentId: "local", id: "studio", name: "Studio", sector: "studio" };
  const data = { ...input, workspaces: [...input.workspaces, studio] };
  const first = render(<Window data={data} />);
  await reply(box, [grant]);
  await reply(local, [grant]);
  act(() => box.deliver({ push: "work.links", links: [] }));
  first.unmount();
  registry.remove("box");
  registry.remove("local");
  render(<Window data={{ ...data, reachable: new Set() }} />);
  expect(tabs()).toBe("code:wl_site,job:campus,job:studio");
});

it("lets the live home take over when the reachable box turns Work off", async () => {
  const box = connect("box");
  const local = connect("local");
  const view = render(<Window />);
  await reply(box, [grant]);
  expect(tabs()).toBe("job:campus");
  view.rerender(<Window data={{ ...input, workOn: new Set(["local"]) }} />);
  expect(local.pendingMethods()).toEqual(["work.links.list"]);
  await reply(local, []);
  expect(tabs()).toBe("code:wl_site,job:campus");
  expect(screen.queryByText("Campus is out of reach.")).toBeNull();
  expect(button("Add repo…")).toBeTruthy();
  expect(box.requests).toEqual([]);
});

it("never shows kept membership for a reachable marked home with Work off", () => {
  localStorage.setItem("docket.oneDocket.links.v1.box", JSON.stringify([grant]));
  const workspaces = input.workspaces.filter((w) => w.environmentId === "local")
    .map((w) => w.kind === "work" ? { ...w, home: "box" } : w);
  render(<Window data={{ ...input, workspaces, workOn: new Set(["local"]) }} />);
  expect(tabs()).toBe("code:wl_site,job:campus");
});

it("waits for the registry, then drops forgotten hosts but keeps registered offline and aliased homes", () => {
  const prefix = "docket.oneDocket.links.v1.";
  for (const host of ["box", "env_mac", "gone"]) {
    localStorage.setItem(prefix + host, JSON.stringify([{ ...grant, workHost: host }]));
  }
  vi.useFakeTimers();
  try {
    const view = render(<Window data={{ ...boxDown, hostIds: undefined }} />);
    act(() => vi.advanceTimersByTime(20_000));
    expectOfflineProject();
    act(() => { connect("local"); });
    act(() => vi.advanceTimersByTime(10_000));
    expect(localStorage.getItem(prefix + "box")).toBeTruthy();
    act(() => { registry.add({ id: "box", name: "Box", routes: [], credentialRef: null }, { paused: true }); });
    act(() => vi.advanceTimersByTime(5_000));
    expect(localStorage.getItem(prefix + "env_mac")).toBeTruthy();
    view.rerender(<Window data={boxDown} />);
    expect(localStorage.getItem(prefix + "gone")).toBeNull();
    expect(localStorage.getItem(prefix + "env_mac")).toBeTruthy();
    expect(localStorage.getItem(prefix + "box")).toBeTruthy();
    expectOfflineProject();

    act(() => registry.remove("box"));
    expect(localStorage.getItem(prefix + "box")).toBeNull();
    expect(tabs()).toBe("code:wl_site,job:campus");
    expect(localStorage.getItem(prefix + "env_mac")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("adds two checked repos in one press and navigates once", async () => {
  const box = connect("box");
  const other = { ...code, id: "web", name: "Web", linkId: "wl_web" };
  render(<Window data={{ ...input, workspaces: [...input.workspaces, other] }} />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Web" }));
  expect(box.requests).toHaveLength(0);
  click("Add 2 repos");
  await reply(box, [grant], true);
  const next = box.requests.shift()!;
  expect(next).toMatchObject({ method: "work.links.set", params: { code: { workspaceId: "web" }, linked: true } });
  await act(async () => next.resolve({ links: [grant, { ...grant, id: "g2", codeWorkspaceId: "web", codeLinkId: "wl_web" }] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(go).toHaveBeenCalledTimes(1);
  expect(tabs()).toBe("job:campus");
});

// Add code brings in a folder Docket does not know.
function Picker({ data = input, pick, choosing }: { data?: GroupInput; pick?: WorkspaceLinks["pickFolder"]; choosing?: boolean }) {
  const model = { ...useWorkspaceLinks(data), pickFolder: pick };
  return choosing
    ? <AddDialog model={model} from={model.identity.tabs.find(tab => tab.job)!.job!} onAdded={go} onClose={() => {}} choosing />
    : <CodeSection model={model} onAdded={go} jobKey="job:campus" />;
}
// Wait for the same dialogs chunk the shell uses, including a cold import when this test runs alone.
async function openFolderDialog() {
  click("Choose folder…");
  await act(() => vi.dynamicImportSettled());
}
const fresh = { id: "new", environmentId: "box", name: "Tools", linkId: "wl_tools", path: "/srv/tools", git: false, createdAt: 3 };
const picks = (path: string) => vi.fn<NonNullable<WorkspaceLinks["pickFolder"]>>((_env, onPick) => onPick(path, "box"));

it("makes a workspace of a new folder, ticks it and links it only at Add", async () => {
  const box = connect("box");
  const pick = picks(fresh.path);
  vi.mocked(createWorkspace).mockResolvedValue(fresh);
  const view = render(<Picker pick={pick} />);
  await reply(box, []);
  click("Add repo…");
  await openFolderDialog();
  expect(pick).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(Function), "Add repos to Campus");
  expect(await screen.findByRole("dialog", { name: "Add tools" })).toBeTruthy();
  click("Add workspace");
  await waitFor(() => expect(createWorkspace).toHaveBeenCalledExactlyOnceWith("box", fresh.path));
  view.rerender(<Picker pick={pick} data={{ ...input, workspaces: [...input.workspaces, fresh] }} />);
  const made = await screen.findByRole("checkbox", { name: "Tools" });
  await waitFor(() => expect(made.getAttribute("aria-checked")).toBe("true"));
  expect(screen.getByRole("checkbox", { name: "Site" }).getAttribute("aria-checked")).toBe("false");
  expect(box.pendingMethods()).toEqual([]);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add tools" })).toBeNull());
  click("Add");
  const request = box.requests.shift()!;
  expect(request).toMatchObject({ method: "work.links.set", params: { workWorkspaceId: job.id, code: { host: "box", workspaceId: "new" }, linked: true } });
  await act(async () => request.reject(new Error("refused: access changed.")));
  expect(screen.getByText("Tools was added as its own workspace. Access changed.")).toBeTruthy();
  expect(go).not.toHaveBeenCalled();
  click("Add");
  await act(async () => box.requests.shift()!.resolve({ links: [{ ...grant, codeWorkspaceId: "new", codeLinkId: fresh.linkId, codeName: fresh.name }] }));
  await waitFor(() => expect(go).toHaveBeenCalledExactlyOnceWith("job:campus", "code:wl_tools"));
});

it("names every new folder a refused Add left unlinked", async () => {
  const box = connect("box");
  const docs = { ...fresh, id: "new2", name: "Docs", linkId: "wl_docs", path: "/srv/docs" };
  let path = fresh.path;
  const pick = vi.fn<NonNullable<WorkspaceLinks["pickFolder"]>>((_env, onPick) => onPick(path, "box"));
  vi.mocked(createWorkspace).mockResolvedValueOnce(fresh).mockResolvedValueOnce(docs);
  const view = render(<Picker pick={pick} />);
  await reply(box, []);
  click("Add repo…");
  await openFolderDialog();
  click("Add workspace");
  view.rerender(<Picker pick={pick} data={{ ...input, workspaces: [...input.workspaces, fresh] }} />);
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "Tools" }).getAttribute("aria-checked")).toBe("true"));
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  path = docs.path;
  await openFolderDialog();
  click("Add workspace");
  view.rerender(<Picker pick={pick} data={{ ...input, workspaces: [...input.workspaces, fresh, docs] }} />);
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "Docs" }).getAttribute("aria-checked")).toBe("true"));
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  click("Add 2 repos");
  await act(async () => box.requests.shift()!.reject(new Error("refused: access changed.")));
  expect(screen.getByText("Docs and Tools were added as their own workspaces. Access changed.")).toBeTruthy();
  expect(box.pendingMethods()).toEqual([]);
});

it("ticks a folder Docket already knows without making a workspace, and says when it is already in", async () => {
  const box = connect("box");
  vi.spyOn(workspaceStore, "workspaces", "get").mockReturnValue([code as never]);
  const view = render(<Picker pick={picks("/site/")} />);
  await reply(box, []);
  click("Add repo…");
  click("Choose folder…");
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "Site" }).getAttribute("aria-checked")).toBe("true"));
  expect(createWorkspace).not.toHaveBeenCalled();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(box.pendingMethods()).toEqual([]);
  click("Cancel");
  act(() => box.deliver({ push: "work.links", links: [grant] }));
  view.rerender(<Picker pick={picks("/site")} />);
  click("Add repo…");
  click("Choose folder…");
  expect(await screen.findByText("Site is already in Campus.")).toBeTruthy();
});

it("offers the folder alone when no repo is left, and nothing where the window has no folder dialog", async () => {
  const box = connect("box");
  const data = { ...input, workspaces: [job] };
  const view = render(<Picker data={data} pick={picks("/x")} />);
  await reply(box, []);
  click("Add repo…");
  expect(button("Choose folder…")).toBeTruthy();
  expect(screen.queryByText("No repos left to add.")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  click("Cancel");
  view.rerender(<Picker data={data} />);
  click("Add repo…");
  expect(await screen.findByText("No repos left to add.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
});

it("hides the new folder button where this window may not make a workspace", async () => {
  const box = connect("box");
  vi.spyOn(registry, "statusOf").mockReturnValue({ ...IDLE_STATUS, lastHello: { ...HELLO, key: "read", caps: ["read"] } });
  render(<Picker pick={picks("/x")} />);
  await reply(box, []);
  click("Add repo…");
  expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
});

it("closes only the Add workspace dialog on Escape and returns focus to Add code", async () => {
  const box = connect("box");
  render(<Picker pick={picks(fresh.path)} />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  button("Choose folder…").focus();
  await openFolderDialog();
  const inner = await screen.findByRole("dialog", { name: "Add tools" });
  await waitFor(() => expect(inner.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add tools" })).toBeNull());
  const outer = screen.getByRole("dialog", { name: "Add repos to Campus" });
  await waitFor(() => expect(document.activeElement).toBe(button("Choose folder…")));
  expect(screen.getByRole("checkbox", { name: "Site" }).getAttribute("aria-checked")).toBe("true");
  expect(createWorkspace).not.toHaveBeenCalled();
});

it("shows the new folder's row as a bone until Docket lists it", async () => {
  const box = connect("box");
  vi.mocked(createWorkspace).mockResolvedValue(fresh);
  const view = render(<Picker pick={picks(fresh.path)} />);
  await reply(box, []);
  click("Add repo…");
  await openFolderDialog();
  click("Add workspace");
  const busy = () => document.querySelector('[role="dialog"] [data-region][aria-busy="true"]');
  await waitFor(() => expect(busy()).not.toBeNull());
  expect(screen.queryByRole("checkbox", { name: "Tools" })).toBeNull();
  view.rerender(<Picker pick={picks(fresh.path)} data={{ ...input, workspaces: [...input.workspaces, fresh] }} />);
  const made = await screen.findByRole("checkbox", { name: "Tools" });
  await waitFor(() => expect(made.getAttribute("aria-checked")).toBe("true"));
  expect(busy()).toBeNull();
});

it("browses the host's folders inside Add code at /ui and keeps what was ticked", async () => {
  web.on = true;
  vi.spyOn(registry, "primaryEnvironmentId", "get").mockReturnValue("box");
  const box = connect("box");
  const pick = vi.fn();
  vi.mocked(createWorkspace).mockResolvedValue(fresh);
  const view = render(<Picker pick={pick} />);
  await reply(box, []);
  click("Add repo…");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Site" }));
  await openFolderDialog();
  expect(pick).not.toHaveBeenCalled();
  const outer = screen.getByText("Add repos to Campus").closest<HTMLElement>('[role="dialog"]')!;
  const browse = await screen.findByRole("dialog", { name: "Add repos to Campus on box" });
  await waitFor(() => expect(browse.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add repos to Campus on box" })).toBeNull());
  expect(outer.isConnected).toBe(true);
  click("Choose folder…");
  click("Use this folder");
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Add tools" })).toBeTruthy());
  click("Add workspace");
  await waitFor(() => expect(createWorkspace).toHaveBeenCalledExactlyOnceWith("box", fresh.path));
  view.rerender(<Picker pick={pick} data={{ ...input, workspaces: [...input.workspaces, fresh] }} />);
  const made = await screen.findByRole("checkbox", { name: "Tools" });
  await waitFor(() => expect(made.getAttribute("aria-checked")).toBe("true"));
  expect(screen.getByRole("checkbox", { name: "Site" }).getAttribute("aria-checked")).toBe("true");
  expect(outer.isConnected).toBe(true);
  expect(box.pendingMethods()).toEqual([]);
});

it("opens on the folder dialog once when New… named the project", async () => {
  const box = connect("box");
  const pick = vi.fn();
  const view = render(<Picker pick={pick} choosing />);
  expect(pick).not.toHaveBeenCalled();
  await reply(box, []);
  view.rerender(<Picker pick={pick} choosing />);
  expect(pick).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(Function), "Add repos to Campus");
});
