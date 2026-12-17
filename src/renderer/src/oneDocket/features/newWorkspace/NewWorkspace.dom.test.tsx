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
  const name = await screen.findByLabelText("Name");
  expect(screen.getByRole("dialog", { name: "New workspace" }).querySelector("[data-slot=dialog-footer]")).toBeTruthy();
  expect(document.querySelector("[data-slot=sheet-content]")).toBeNull();
  fireEvent.change(name, { target: { value: "  Office " } });
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("box", { name: "Office", sector: null }));
  expect(rail.onSelectProject).toHaveBeenCalledExactlyOnceWith("/office");
});

it("opens the local folder picker without a computer choice", async () => {
  vi.mocked(work.useWorkHosts).mockReturnValue(new Set());
  render(<NewWorkspace rail={rail} identity={identity} close={vi.fn()} />);
  expect(screen.queryByText(/Create a project for Work|Choose a folder to open/)).toBeNull();
  expect(await screen.findByText("You can add it to a project later.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));
  await waitFor(() => expect(rail.onOpenProject).toHaveBeenCalledExactlyOnceWith(undefined, "Add workspace"));
});

it.each([false, true])("keeps Cancel alone in the project footer when Work is available=%s but creation is not", async enabled => {
  if (!enabled) vi.mocked(work.useWorkHosts).mockReturnValue(new Set());
  vi.mocked(registry.holds).mockReturnValue(false);
  const close = vi.fn();
  render(<NewWorkspace rail={rail} identity={identity} close={close} />);
  fireEvent.click(await screen.findByText("Project"));
  expect(await screen.findByText(enabled ? /don’t have permission/ : /Turn on Work/)).toBeTruthy();
  expect(document.querySelector("[data-slot=dialog-footer]")?.textContent).toBe("Cancel");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("keeps the name through a failed request and locks the dialog while it runs", async () => {
  const request = Promise.withResolvers<never>();
  const create = vi.spyOn(actions, "createWorkWorkspace").mockReturnValue(request.promise);
  const close = vi.fn();
  render(<NewWorkspace rail={rail} identity={identity} close={close} />);
  const name = await screen.findByLabelText("Name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "Office" } });
  fireEvent.submit(name.closest("form")!);
  expect(create).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe("true");
  expect(name.disabled).toBe(true);
  fireEvent.keyDown(name, { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  request.reject(new Error("Couldn’t create the project."));
  await waitFor(() => expect(name.disabled).toBe(false));
  expect(name.value).toBe("Office");
  expect(screen.getByText("Couldn’t create the project.")).toBeTruthy();
});

it("keeps the draft and does not start creation if its link has vanished", async () => {
  const create = vi.spyOn(actions, "createWorkWorkspace");
  render(<NewWorkspace rail={rail} identity={identity} close={vi.fn()} />);
  const name = await screen.findByLabelText("Name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "Office" } });
  vi.mocked(registry.link).mockReturnValue(undefined);
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));
  expect(await screen.findByText(/Work is out of reach/)).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  expect(name.value).toBe("Office");
});
