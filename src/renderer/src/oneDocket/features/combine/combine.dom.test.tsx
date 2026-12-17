// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { registry, IDLE_STATUS } from "../../../lib/connection";
import { FakeTransport, HELLO } from "../../../lib/connection/testing";
import type { GroupInput } from "../../identity";
import { AddToJobItem, CodeSection, useWorkspaceLinks } from "./index";
import { Button } from "../../../components/ui/button";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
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
      <AddToJobItem model={model} onAdded={go} codeKey="code:wl_site" rows={[]} label="Site menu" onPick={() => {}}
        trigger={<Button>Site menu</Button>} />
    </>
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
  if (side === "job") click("Add code…");
  else {
    click("Site menu");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add to a job…" }));
  }
  const radio = await screen.findByRole("radio", { name: side === "job" ? "Site" : "Campus" });
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  expect(button("Add").hasAttribute("disabled")).toBe(true);
  fireEvent.click(radio);
  expect(screen.getByRole("dialog", { name: side === "job" ? "Add code to Campus" : "Add Site to a project" })).toBeTruthy();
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
  expect(toast.mock.calls[0][0]).toBe("Added Site to Campus");
  toast.mock.calls[0][1].action.onClick();
  await reply(box, [], false);
  expect(tabs()).toBe("code:wl_site,job:campus");
  await add(box, "code");
  click("Remove from Campus");
  expect(box.pendingMethods()).toEqual([]);
  click("Remove from Campus");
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
  click("Add code…");
  await act(async () => box.requests.shift()!.reject(new Error("offline")));
  click("Retry");
  await reply(box, []);
  fireEvent.click(await screen.findByRole("radio", { name: "Site" }));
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
  click("Retry");
  expect(retry.mock.calls).toEqual([["box"], ["local"]]);
});
it("keeps a read-only key from adding and removing", async () => {
  const box = connect("box");
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["box", { ...IDLE_STATUS, lastHello: { ...HELLO, key: "read", caps: ["read"] } }]]));
  render(<Window />);
  await reply(box, [grant]);
  expect(screen.queryByText("Add code…")).toBeNull();
  expect(screen.queryByText("Remove")).toBeNull();
  expect(screen.getByText("Site")).toBeTruthy();
});

it("keeps one list per home and preserves a second job when removing the first", async () => {
  const box = connect("box");
  const other = { ...job, id: "studio", sector: "studio", name: "Studio" };
  const second = { ...grant, id: "second", workWorkspaceId: other.id, workSector: other.sector, workName: other.name };
  render(<Window data={{ ...input, workspaces: [...input.workspaces, other] }} />);
  expect(box.pendingMethods()).toEqual(["work.links.list"]);
  await reply(box, [grant, second]);
  click("Remove from Campus");
  click("Remove from Campus");
  await reply(box, [second], false);
  expect(tabs()).toBe("job:campus,job:studio");
  expect(box.requests).toEqual([]);
});

it("uses the wire id of code away from the job and removes the saved pair after a home copy appears", async () => {
  const box = connect("box");
  const local = connect("local");
  const view = render(<Window data={{ ...input, workspaces: input.workspaces.filter((w) => w !== code) }} />);
  await reply(box, []);
  click("Add code…");
  fireEvent.click(await screen.findByRole("radio", { name: "Site" }));
  click("Add");
  const remote = { ...grant, codeHost: "env_mac", codeWorkspaceId: "copy" };
  const params = { workWorkspaceId: job.id, code: { host: "env_mac", workspaceId: "copy", linkId: code.linkId, name: code.name } };
  const request = box.requests.shift()!;
  expect(request).toMatchObject({ method: "work.links.set", params: { ...params, linked: true } });
  await act(async () => request.resolve({ links: [remote] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  view.rerender(<Window />);
  click("Remove from Campus");
  click("Remove from Campus");
  const remove = box.requests.shift()!;
  expect(remove).toMatchObject({ method: "work.links.set", params: { ...params, linked: false } });
  await act(async () => remove.resolve({ links: [] }));
  expect([...box.requests, ...local.requests]).toEqual([]);
});

it.each([[], [{ ...grant, id: "another-grant" }]].map((links) => ({ links })))("keeps newer pushes ahead of an Add reply ($links)", async ({ links }) => {
  const box = connect("box");
  render(<Window />);
  await reply(box, []);
  click("Add code…");
  fireEvent.click(await screen.findByRole("radio", { name: "Site" }));
  click("Add");
  act(() => box.deliver({ push: "work.links", links }));
  await reply(box, [grant], true);
  expect(tabs()).toBe(links.length ? "job:campus" : "code:wl_site,job:campus");
  expect(go).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
