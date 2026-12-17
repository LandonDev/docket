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
function mount(row: Home, over: Partial<Homes> = {}) {
  const homes: Homes = { list: { homes: [row], copies: [] }, loading: false, local: "local", own: false, releaseOn: "box", reload: vi.fn(), ...over };
  const close = vi.fn();
  const request = vi.fn(async () => ({ released: true, removed: true }));
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<ProjectSettings name="School" sector={row.sector} job={job} links={links} homes={homes} onAdded={vi.fn()} close={close} />);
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
  await screen.findByText("Lives on Desk");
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
