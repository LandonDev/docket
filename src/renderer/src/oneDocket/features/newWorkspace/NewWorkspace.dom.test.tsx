// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as connection from "../../../lib/connection";
import { registry, type EnvironmentStatus } from "../../../lib/connection";
import * as work from "../../../lib/workSwitch";
import * as actions from "../../../work/shell/actions";
import { workspaceIdentity } from "../../identity";
import { creationHome, NewWorkspace } from "./NewWorkspace";

const open = (headless: boolean) => ({
  transport: "open", lastHello: { build: { headless }, caps: ["admin"] },
}) as unknown as EnvironmentStatus;
const statuses = new Map([["other", open(false)], ["local", open(false)], ["box", open(true)]]);
const hosts = new Set(statuses.keys());
const identity = workspaceIdentity({ workspaces: [], links: [], primary: "local", box: "box", ownOrder: [], reachable: hosts, workOn: hosts });
const rail = { onOpenChats: vi.fn(), onOpenProject: vi.fn(), onSelectProject: vi.fn() };
const result = { environmentId: "box", id: "j", name: "Office", path: "/office", kind: "work", git: false, createdAt: 1 };

vi.mock("./useSectors", () => ({
  useSectors: () => ({ state: "offline", busy: false, retry: vi.fn() }),
}));

beforeEach(() => {
  vi.spyOn(connection, "useEnvironmentStatuses").mockReturnValue(statuses);
  vi.spyOn(work, "useWorkHosts").mockReturnValue(hosts);
  vi.spyOn(registry, "holds").mockReturnValue(true);
  vi.spyOn(registry, "link").mockReturnValue({ connected: true } as never);
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("prefers the box with Work on, falls back locally and never picks another host", () => {
  expect(creationHome("local", hosts, statuses)).toBe("box");
  expect(creationHome("local", new Set(["local", "other"]), statuses)).toBe("local");
  expect(creationHome("local", new Set(["other"]), statuses)).toBeNull();
  expect(creationHome("local", hosts, new Map([["box", connection.IDLE_STATUS], ["local", open(false)]]))).toBe("local");
});

it("lets a project without a sector use the native creation path and enters it", async () => {
  const create = vi.spyOn(actions, "createWorkWorkspace").mockResolvedValue(result);
  render(<NewWorkspace rail={rail} identity={identity} close={vi.fn()} />);
  const name = await screen.findByLabelText("Project name");
  fireEvent.change(name, { target: { value: "  Office " } });
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("box", { name: "Office", sector: null }));
  expect(rail.onSelectProject).toHaveBeenCalledExactlyOnceWith("/office");
});

it("opens the local folder picker without a computer choice", async () => {
  vi.mocked(work.useWorkHosts).mockReturnValue(new Set());
  render(<NewWorkspace rail={rail} identity={identity} close={vi.fn()} />);
  expect(screen.queryByText(/Create a project for Work|Choose a folder to open/)).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));
  expect(rail.onOpenProject).toHaveBeenCalledExactlyOnceWith(undefined, "Add workspace");
});

it("keeps the draft and does not start creation if its link has vanished", async () => {
  const create = vi.spyOn(actions, "createWorkWorkspace");
  render(<NewWorkspace rail={rail} identity={identity} close={vi.fn()} />);
  const name = await screen.findByLabelText("Project name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "Office" } });
  vi.mocked(registry.link).mockReturnValue(undefined);
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  expect(await screen.findByText(/Work is out of reach/)).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  expect(name.value).toBe("Office");
});
