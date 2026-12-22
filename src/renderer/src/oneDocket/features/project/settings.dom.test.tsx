// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Home } from "@shared/contract-work-home";
import { registry } from "../../../lib/connection";
import { workspaceIdentity, type JobGroup } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { ProjectSettings } from "./ProjectSettings";
import { canRelease, releaseHome, removeStandIn, type Homes } from "./homes";
import * as outbox from "../../../work/outbox/store";
import { sessionStore } from "../../../lib/tcserver/store";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const home: Home = { home: "box", name: "Desk", sector: "purdue" };
const identity = workspaceIdentity({
  primary: "local", box: "box", reachable: new Set(["box", "local"]), workOn: new Set(["box", "local"]), ownOrder: [],
  workspaces: [
    { id: "w", name: "School", path: "/school", sector: "purdue", environmentId: "box", kind: "work" },
    { id: "s", name: "School", path: "/scratch", sector: "purdue", environmentId: "local", kind: "work", home: "box" },
  ] as never, links: [],
});
const job = identity.groups.get("job:purdue") as JobGroup;
const links: WorkspaceLinks = { identity, links: [], retry: vi.fn(), add: vi.fn(), remove: vi.fn(), state: () => "readonly" };
function mount(row: Home, over: Partial<Homes> = {}, failRead = false, state: "readonly" | "ready" = "readonly") {
  const homes: Homes = { list: { homes: [row], copies: [] }, loading: false, local: "local", own: false, releaseOn: "box", reload: vi.fn(), ...over };
  const close = vi.fn();
  const request = vi.fn(async () => ({ released: true, removed: true, folded: true, addons: [{ id: "old", name: "notes" }] }));
  if (failRead) request.mockRejectedValueOnce(new Error("Offline"));
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<ProjectSettings name="School" sector={row.sector} job={job} links={{ ...links, state: () => state }} homes={homes} onAdded={vi.fn()} close={close} />);
  return { close, request, link };
}

it.each(["missing", "removed"] as const)("only releases a %s home on confirmation with the exact claim", async status => {
  const { request, close, link } = mount({ ...home, status });
  fireEvent.click(await screen.findByRole("button", { name: "Release" }));
  const confirm = await screen.findByRole("alertdialog");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Release" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(link).toHaveBeenCalledWith("box");
  expect(request).toHaveBeenCalledWith("work.home.release", { home: "box", sector: "purdue" }, { retry: false });
});
it("never offers release for an offline home or without access", async () => {
  expect(canRelease({ ...home, status: "offline" })).toBe(false);
  mount({ ...home, status: "missing" }, { releaseOn: undefined });
  await screen.findByText(/missing from/);
  expect(screen.queryByText("Release")).toBeNull();
  expect(screen.queryByText("Unused stand-in")).toBeNull();
});
it("hides a local stand-in with a thread, or an unresolved Outbox", async () => {
  vi.spyOn(sessionStore, "metas").mockReturnValue([{ environmentId: "local", workspaceId: "s" }] as never);
  vi.spyOn(outbox, "useOutbox").mockReturnValue({ complete: false, waiting: [] } as never);
  mount(home, { own: true });
  await screen.findByText("Lives on the box");
  expect(screen.queryByText("Unused stand-in")).toBeNull();
});
it("removes only the unused local stand-in after a separate press", async () => {
  vi.spyOn(outbox, "useOutbox").mockReturnValue({ complete: true, waiting: [] } as never);
  const { request, close, link } = mount(home, { own: true });
  fireEvent.click(await screen.findByRole("button", { name: "Remove stand-in" }));
  const confirm = await screen.findByRole("alertdialog");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(link).toHaveBeenCalledWith("local");
  expect(request).toHaveBeenCalledWith("work.standIn.remove", { workspaceId: "s" }, { retry: false });
});
it("never contacts a missing link for either action", async () => {
  vi.spyOn(registry, "link").mockReturnValue(undefined);
  await expect(removeStandIn("s")).rejects.toThrow(/out of reach/);
  await expect(releaseHome("gone", { ...home, status: "missing" })).rejects.toThrow(/again/);
});

it("uses the box name even when the connection label is a raw hostname", () => {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "box", name: "school-srv.local" }] as never);
  mount(home, { list: undefined });
  expect(screen.getByText("Lives on the box")).toBeTruthy();
  expect(screen.getAllByText(/^Lives on /)).toHaveLength(1);
});

it.each([["darwin", "Studio"], ["win32", "Office PC"]])("keeps the named %s home", (platform, name) => {
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue([{ id: "office", name, platform }] as never);
  mount({ ...home, home: "office" });
  expect(screen.getByText("Lives on " + name)).toBeTruthy();
});

it("puts the computer name in the middle of a sentence", () => {
  mount({ ...home, name: "The box" });
  expect(screen.getByText("Lives on the box")).toBeTruthy();
});

it("prefers the host facts name and never prints connection ids or raw sectors", async () => {
  const { hostFactsStore } = await import("../../../lib/hostFacts");
  const wire = "od-30d09a";
  const facts = hostFactsStore.getState();
  try {
    mount({ ...home, home: wire, name: wire, sector: "private_key" });
    expect(screen.queryByText(/Lives on|private_key/)).toBeNull();
    const { act } = await import("@testing-library/react");
    act(() => hostFactsStore.setState({ rows: { local: { [wire]: { name: "Office" } as never } } }));
    expect(await screen.findByText("Lives on Office")).toBeTruthy();
    expect(screen.queryByText(/od-30d09/)).toBeNull();
  } finally { hostFactsStore.setState(facts, true); }
});

it("titles the sheet once and skips a matching sector and an empty read-only Code section", () => {
  const homes = { list: { homes: [home], copies: [] }, loading: false, own: false } as Homes;
  render(<ProjectSettings name="Purdue" sector="purdue" job={{ ...job, label: "Purdue" }} homes={homes}
    links={links} onAdded={vi.fn()} close={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "Purdue" })).toBeTruthy();
  expect(screen.getAllByText("Purdue")).toHaveLength(1);
  expect(screen.queryByText(/Sector|Code/)).toBeNull();
});

const second = { sector: home.sector, home: home.home, computer: identity.wireHost("local"), workspaceId: "local-copy" };

it("asks once for the exact local copy and sends nothing on Cancel", async () => {
  const { request, close, link } = mount(home, { own: true, list: { homes: [home], copies: [second] } });
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Fold into the box…" }));
  open();
  const confirm = await screen.findByRole("alertdialog");
  expect(confirm.textContent).toContain("own add-ons, settings, rules, links and grants stop applying");
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(request).not.toHaveBeenCalled();
  open();
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Fold" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(link).toHaveBeenCalledWith("local");
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("work.home.fold", { workspaceId: second.workspaceId, sector: "purdue", home: "box" }, { retry: false });
});

it.each(["remote", "offline", "not owned"])("only reports a second copy when %s", state => {
  const row = state === "offline" ? { ...home, status: "offline" as const } : home;
  mount(row, { own: state !== "not owned", list: { homes: [row], copies: [state === "remote" ? { ...second, computer: "other" } : second] } });
  expect(screen.queryByRole("button", { name: /Fold into/ })).toBeNull();
  expect(screen.getByText(/second copy/)).toBeTruthy();
});

it("lets the owner remove an old add-on from Previous settings even with an unsaved edit", async () => {
  const { request, link } = mount(home, { own: true, list: { homes: [home], copies: [], localFiles: {
    retained: ["s"], unsaved: [{ workspaceId: "s", disk: "/here/edit.docx" }],
  } } });
  expect(request).toHaveBeenCalledWith("work.home.previous", { workspaceId: "s" }, { retry: false });
  expect(screen.getByText("/here/edit.docx")).toBeTruthy();
  expect(link).toHaveBeenCalledWith("local");
  const remove = await screen.findByRole("button", { name: "Remove notes" });
  fireEvent.click(remove);
  const confirm = await screen.findByRole("alertdialog");
  expect(confirm.textContent).toContain("Pending sends");
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByText("notes")).toBeNull());
  expect(request).toHaveBeenLastCalledWith("work.home.removeAddon", { workspaceId: "s", addonId: "old" }, { retry: false });
});

it("retries a failed local read and leaves the old add-on in place on Cancel", async () => {
  const { request } = mount(home, { own: true, list: { homes: [home], copies: [], localFiles: {
    retained: ["s"], unsaved: [],
  } } }, true);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove notes" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByText("notes")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith("work.home.previous", { workspaceId: "s" }, { retry: false });
});

it.each([true, false])("keeps retained folders and orphaned drafts out of removal, retained %s", kept => {
  vi.spyOn(outbox, "useOutbox").mockReturnValue({ complete: true, waiting: [] } as never);
  mount(home, { own: true, list: { homes: [home], copies: [], localFiles: {
    retained: kept ? ["s"] : [], unsaved: kept ? [] : [{ workspaceId: "s", disk: "/here/edit.docx" }],
  } } });
  expect(screen.queryByText("Unused stand-in")).toBeNull();
  expect(screen.getByText(kept ? /original folder/ : "/here/edit.docx")).toBeTruthy();
});

it("Purdue's sheet holds the limit on who reads its threads and no flip, only once its links are read", async () => {
  mount(home, {}, false, "ready");
  expect((await screen.findByRole("switch", { name: "Keep threads to this job" })).getAttribute("aria-checked")).toBe("true");
  expect(screen.queryByRole("switch", { name: "Keep work and code apart" })).toBeNull();
  cleanup();
  mount(home);
  await screen.findByText("Lives on the box");
  expect(screen.queryByRole("switch")).toBeNull();
});
