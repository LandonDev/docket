// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { searchFrame } from "../../../lib/search/bridge";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import { SearchButton } from "./SearchButton";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("publishes workspace hits without a live link and keeps the same scope across frame updates", () => {
  const identity = workspaceIdentity({
    primary: "local", box: null, reachable: new Set(), workOn: new Set(), ownOrder: [], links: [],
    workspaces: [{ id: "a", environmentId: "other", linkId: "wl_site", path: "/repo", name: "Site" }] as WorkspaceMeta[],
  });
  const navigate = vi.fn();
  const route = { version: 2, kind: "utility", utility: "search" };
  const ports = { identity, navigate, getRoute: () => route } as unknown as FramePorts;
  const view = render(<SearchButton ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: /Search/ }));
  expect(navigate).toHaveBeenCalledWith(route);
  const catalog = searchFrame()?.catalog;
  expect(catalog?.getSnapshot()).toMatchObject({ repos: [{ key: ["code:wl_site"], copies: [{ state: "offline" }] }] });
  const next = vi.fn();
  view.rerender(<SearchButton ports={{ ...ports, navigate: next }} />);
  expect(searchFrame()?.catalog).toBe(catalog);
  searchFrame()?.navigate({ version: 1, kind: "workspace", target: { host: "other", workspaceId: "a" } });
  expect(next).toHaveBeenCalledWith({ version: 2, kind: "workspace", workspaceKey: "code:wl_site" });
  view.unmount();
  expect(searchFrame()).toBeNull();
});

it("opens shared search on the native checkout without a computer picker or host filters", async () => {
  const scroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  onTestFinished(() => { Element.prototype.scrollIntoView = scroll; });
  const { SearchView } = await import("../../../surfaces/SearchView");
  const { IDLE_STATUS, registry } = await import("../../../lib/connection");
  const { HELLO } = await import("../../../lib/connection/testing");
  const envs = ["local", "remote"].map(id => ({ id, name: "Computer " + id, routes: [], credentialRef: null }));
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(envs);
  vi.spyOn(registry, "statuses").mockReturnValue(new Map(envs.map(({ id }) => [
    id, { ...IDLE_STATUS, transport: "open" as const, lastHello: { ...HELLO, environmentId: id } },
  ])));
  vi.spyOn(registry, "holds").mockReturnValue(true);
  const identity = workspaceIdentity({
    primary: "local", box: null, reachable: new Set(), workOn: new Set(), ownOrder: [], links: [],
    hostIds: new Map([["local", "pc"]]),
    workspaces: [{ id: "a", environmentId: "local", path: "/repo", name: "Site" }] as WorkspaceMeta[],
  });
  const ports = { identity, navigate: vi.fn(), member: { host: "pc", workspaceId: "a" },
    getRoute: () => ({ kind: "utility", utility: "search" }) } as unknown as FramePorts;
  render(<SearchButton ports={ports} />);
  expect(searchFrame()?.location).toEqual({ environmentId: "local", workspaceId: "a", projectId: null });
  const view = render(<SearchView open cwd="/repo" recents={[]} onOpenProject={vi.fn()} onOpenSession={vi.fn()}
    onClose={vi.fn()} onOpenFile={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText("Search everything…"), { target: { value: "type:project host:missing" } });
  expect(await screen.findByText("Site")).toBeTruthy();
  expect(view.container.querySelector("[data-host-mark]")).toBeNull();
  expect(screen.queryByLabelText("Hosts searched")).toBeNull();
  expect(screen.queryByText(/Computer local|Computer remote/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Filter/i }));
  expect(await screen.findByText("Type")).toBeTruthy();
  expect(screen.queryByText("Host")).toBeNull();
  view.unmount();
});
