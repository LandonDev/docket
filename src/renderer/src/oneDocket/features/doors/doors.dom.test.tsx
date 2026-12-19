// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { emptyAccounts } from "@server/shared/accounts";
import { headerStore, initialHeaderState } from "../../../stores/header";
import * as threadMenu from "../../../chrome/useThreadMenu";
import { FootMenu } from "./FootMenu";
import * as signIn from "../../../chrome/SignInRow";
import * as update from "../../../chrome/UpdateRow";
import * as away from "../../../lib/away";
import { noteBootResume, resetBootResume } from "../../../lib/bootResume";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import { limitStripChunk, menuChunk } from "../../../surfaces/chunks";
import { warmMenus } from "../../../chrome/menuRows";
import { tooltipChunk, warmTooltips } from "../../../components/ui/tooltip";
import { IS_MAC } from "../../../lib/platform";
import * as watchers from "../../../lib/videoWatchers";
import * as accounts from "../../../stores/accounts";
import type { FramePorts } from "../../ports";
import * as updateStore from "../../../lib/updateStore";
import { shell } from "../../../stores/shell";
import { resetClosed } from "./closed";
import { workspaceLayout } from "../layout";
import { Notices } from "./Notices";
import { SideFoot } from "./SideFoot";
import { navigationRows } from "./ThreadActions";
import { doorKey } from "./shortcut";

const toast = vi.hoisted(() => vi.fn());
const warm = vi.hoisted(() => vi.fn());
vi.mock("../../../chrome/toastSync", () => ({ loadToast: async () => toast }));
vi.mock("../../../lib/monaco/focusBoot", () => ({ warmProjectForCwd: warm }));
vi.mock("../../../stores/project", async original => ({
  ...await original<typeof import("../../../stores/project")>(),
  useProjectCwds: () => ({ sidebarCwd: "/folder", gitCwd: "/repo" }),
}));

const whatsNew = vi.fn();
const ports = { rail: { onOpenWhatsNew: whatsNew }, getRoute: () => ({ kind: "chats" }) } as unknown as FramePorts;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStore.reset();
  headerStore.setState(initialHeaderState());
  resetBootResume();
  localStorage.clear();
  resetClosed();
});

it("keeps routine update checks out of the header and opens the installed notes through the rail", () => {
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: null, signedIn: false });
  const state = vi.spyOn(update, "useUpdateRowState").mockReturnValue({ kind: "check" });
  const view = render(<Notices ports={ports} />);
  expect(view.container.textContent).toBe("");
  state.mockReturnValue({ kind: "updated", version: "1.2" });
  view.rerender(<Notices ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: /what's new/i }));
  expect(whatsNew).toHaveBeenCalledWith("1.2");
  expect(warm).toHaveBeenCalledExactlyOnceWith("/repo");
});

it("keeps Sign in and Stop independent and never prints the viewer's name", async () => {
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: "codex", signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  vi.spyOn(watchers, "useVideoWatchers").mockReturnValue([{ name: "Private name", driving: true }] as never);
  const stop = vi.spyOn(watchers, "stopWatchers").mockResolvedValue(null);
  const view = render(<Notices ports={ports} />);
  expect(view.container.textContent).not.toContain("Private name");
  expect(screen.getByText(/Sign in to ChatGPT/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /controlling.*Stop/ })); });
  expect(stop).toHaveBeenCalledOnce();
});

it("closes the sign-in notice without signing in, across a remount, until he has signed in and out again", () => {
  const target = vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: "codex", signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  const view = render(<Notices ports={ports} />);
  const close = screen.getByRole("button", { name: "Close sign-in notice" });
  expect(close.tagName).toBe("BUTTON");
  fireEvent.click(close);
  expect(view.container.textContent).toBe("");
  expect(view.container.querySelector("button")).toBeNull();
  view.unmount();
  // A new launch, the accounts not yet read: still closed.
  const again = render(<Notices ports={ports} />);
  expect(again.container.textContent).toBe("");
  // Another provider to sign in to is another notice.
  target.mockReturnValue({ provider: "claude", signedIn: false });
  again.rerender(<Notices ports={ports} />);
  expect(screen.getByText(/Sign in to Claude/)).toBeTruthy();
  target.mockReturnValue({ provider: "codex", signedIn: false });
  again.rerender(<Notices ports={ports} />);
  expect(again.container.textContent).toBe("");
  // Signed in, then out: the notice is a new one.
  target.mockReturnValue({ provider: null, signedIn: true });
  again.rerender(<Notices ports={ports} />);
  target.mockReturnValue({ provider: "codex", signedIn: false });
  again.rerender(<Notices ports={ports} />);
  expect(screen.getByText(/Sign in to ChatGPT/)).toBeTruthy();
});

it("closes an update for that version only, never installing it, and closes Updated through the shell", () => {
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: null, signedIn: false });
  const state = vi.spyOn(update, "useUpdateRowState").mockReturnValue({ kind: "available", version: "1.0.9", retry: false });
  const dismiss = vi.spyOn(shell, "dismissUpdate").mockImplementation(() => {});
  const install = vi.spyOn(updateStore.updateStore, "install").mockResolvedValue(undefined as never);
  const view = render(<Notices ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: "Close update notice" }));
  expect(view.container.textContent).toBe("");
  expect(install).not.toHaveBeenCalled();
  state.mockReturnValue({ kind: "available", version: "1.0.10", retry: false });
  view.rerender(<Notices ports={ports} />);
  expect(view.container.textContent).toContain("1.0.10");
  state.mockReturnValue({ kind: "available", version: "1.0.9", retry: true });
  view.rerender(<Notices ports={ports} />);
  expect(view.container.textContent).toContain("Retry");
  state.mockReturnValue({ kind: "checking" });
  view.rerender(<Notices ports={ports} />);
  expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
  state.mockReturnValue({ kind: "updated", version: "1.0.9" });
  view.rerender(<Notices ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: "Close update notice" }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(whatsNew).not.toHaveBeenCalled();
});

it("closes the watched sign without stopping anyone, and says it again for a new viewer", () => {
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: null, signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  const who = vi.spyOn(watchers, "useVideoWatchers").mockReturnValue([{ id: "a" }] as never);
  const stop = vi.spyOn(watchers, "stopWatchers").mockResolvedValue(null);
  const view = render(<Notices ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: "Close watch notice" }));
  expect(stop).not.toHaveBeenCalled();
  expect(view.container.querySelector("[data-watched-line]")).toBeNull();
  who.mockReturnValue([{ id: "a" }, { id: "b" }] as never);
  view.rerender(<Notices ports={ports} />);
  expect(view.container.querySelector("[data-watched-line]")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close watch notice" }));
  // It ended, and the same viewer comes back: a new watching.
  who.mockReturnValue([] as never);
  view.rerender(<Notices ports={ports} />);
  who.mockReturnValue([{ id: "a" }] as never);
  view.rerender(<Notices ports={ports} />);
  expect(view.container.querySelector("[data-watched-line]")).not.toBeNull();
});

it("announces resumed threads once across remounts without naming computers", async () => {
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: null, signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  noteBootResume("first", 2, 42);
  noteBootResume("second", 3, 43);
  const view = render(<Notices ports={ports} />);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("5 threads resumed after restart"));
  view.unmount();
  render(<Notices ports={ports} />);
  expect(toast).toHaveBeenCalledOnce();
});

it("uses the existing Away switch and keeps usage per provider", async () => {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  vi.spyOn(away, "startAway").mockImplementation(() => {});
  const toggle = vi.spyOn(away, "toggleAway").mockImplementation(() => {});
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  const snapshot = emptyAccounts();
  snapshot.providers.claude.profiles = [{ name: "personal", email: "", createdAt: 1, active: true }];
  vi.spyOn(accounts, "useAccounts").mockReturnValue({ snapshot, loaded: true } as never);
  render(<SideFoot ports={ports} />);
  fireEvent.click(screen.getByRole("switch"));
  expect(toggle).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Claude usage/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  expect((await screen.findByRole("dialog", { name: "Usage" })).textContent).toContain("Claude");
});

it("reserves computer destinations for the thread menu, away from navigation", () => {
  const actions = navigationRows([
    { kind: "item", id: "rename", label: "Rename" },
    { kind: "sep" },
    { kind: "sub", id: "open-on", label: "Open on", items: [] },
    { kind: "item", id: "move:remote", label: "Move" },
    { kind: "item", id: "moving", label: "Moving" },
  ]);
  expect(actions).toEqual([{ kind: "item", id: "rename", label: "Rename" }]);
});

it.each(["p", "j"] as const)("uses shifted %s and leaves native keys, repeats and editors alone", key => {
  const chord = { key, metaKey: IS_MAC, ctrlKey: !IS_MAC, shiftKey: true };
  const press = (extra: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { ...chord, ...extra });
  expect(doorKey(press(), key)).toBe(true);
  expect(doorKey(press({ shiftKey: false }), key)).toBe(false);
  expect(doorKey(press({ altKey: true }), key)).toBe(false);
  expect(doorKey(press({ repeat: true }), key)).toBe(false);
  const editor = document.createElement("div");
  editor.dataset.editorKeys = "document";
  const event = press();
  editor.dispatchEvent(event);
  expect(doorKey(event, key)).toBe(false);
});

it("puts one limit notice in the frame for a stopped thread even after its link is gone", async () => {
  await limitStripChunk.load();
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: null, signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  const now = Date.now();
  sessionStore.hydrate([{ environmentId: "gone", sessions: [{
    id: "stopped", provider: "claude", model: "claude-fable-5-2", status: "idle",
    title: "Stopped", cwd: "/repo", parentId: null, archived: false, createdAt: 1, updatedAt: 1,
    canContinue: true, treeCanContinue: true,
    failure: {
      kind: "rate_limited", account: null, summary: "Limit", cause: "No room.",
      limit: { window: { model: "Fable" }, resetsAt: now + 60000, asOf: now, room: false },
      resume: { state: "spent", made: 3 },
    },
  } as never] }]);
  const { container } = render(<Notices ports={ports} />);
  await waitFor(() => expect(container.querySelectorAll("[data-limit]")).toHaveLength(1));
  const notice = container.querySelector(".one-limit [data-limit]");
  expect(notice?.closest(".one-limit")?.querySelector("span")?.textContent).toBe("Claude limit");
  expect(notice?.querySelector("[data-limit-title]")?.textContent).toContain("Fable");
  expect(notice?.querySelector("[data-limit-detail]")?.textContent).toBe("1 thread stopped");
  // The close is the line's last control; it hides the line and leaves the thread as it was.
  const close = notice?.querySelector<HTMLElement>("[data-notice-close]");
  expect(close?.getAttribute("aria-label")).toMatch(/^Close .*Fable/);
  expect(notice?.lastElementChild?.contains(close ?? null) || notice?.lastElementChild === close).toBe(true);
  const call = vi.spyOn(registry, "environment");
  fireEvent.click(close!);
  await waitFor(() => expect(container.querySelectorAll("[data-limit]")).toHaveLength(0));
  expect(call).not.toHaveBeenCalled();
  expect(container.querySelector(".one-notices")?.querySelector("button")).toBeNull();
});

it("hides a limit line he closed on another of his computers, and shares only a limit line's close", async () => {
  await limitStripChunk.load();
  vi.spyOn(signIn, "useSignIn").mockReturnValue({ provider: "codex", signedIn: false });
  vi.spyOn(update, "useUpdateRowState").mockReturnValue(null);
  localStorage.clear();
  resetClosed();
  const share = vi.spyOn(workspaceLayout, "closeNotice").mockImplementation(() => undefined);
  const now = Date.now();
  const resetsAt = now + 60000;
  sessionStore.hydrate([{ environmentId: "gone", sessions: [{
    id: "held", provider: "claude", model: "claude-fable-5-2", status: "idle",
    title: "Stopped", cwd: "/repo", parentId: null, archived: false, createdAt: 1, updatedAt: 1,
    canContinue: true, treeCanContinue: true,
    failure: {
      kind: "rate_limited", account: null, summary: "Limit", cause: "No room.",
      limit: { window: { model: "Fable" }, resetsAt, asOf: now, room: false },
      resume: { state: "spent", made: 3 },
    },
  } as never] }]);
  const view = render(<Notices ports={ports} />);
  await waitFor(() => expect(view.container.querySelectorAll("[data-limit]")).toHaveLength(1));
  // His own close goes to the layout by the line's key, with what the line showed.
  fireEvent.click(view.container.querySelector<HTMLElement>("[data-limit] [data-notice-close]")!);
  expect(share).toHaveBeenCalledOnce();
  const [key, shown] = share.mock.calls[0];
  expect(key).toMatch(/^limit:claude:/);
  expect(JSON.parse(shown)).toEqual([false, resetsAt, "held"]);
  // The sign-in notice is this computer's: closing it shares nothing.
  fireEvent.click(screen.getByRole("button", { name: "Close sign-in notice" }));
  expect(share).toHaveBeenCalledOnce();
  view.unmount();
  // A new window with no close of its own: the layout's close hides the line.
  resetClosed();
  localStorage.clear();
  vi.spyOn(workspaceLayout, "getSnapshot").mockReturnValue({ ...workspaceLayout.getSnapshot(), closed: { [key]: shown } });
  const again = render(<Notices ports={ports} />);
  await waitFor(() => expect(again.container.textContent).toContain("Sign in"));
  expect(again.container.querySelectorAll("[data-limit]")).toHaveLength(0);
});

it("keeps Move and Open on in the foot menu and delegates a pick for the shown thread", async () => {
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  vi.spyOn(registry, "holds").mockReturnValue(true);
  const id = "menu-thread";
  sessionStore.hydrate([{ environmentId: "box", sessions: [{
    id, title: "Menu", provider: "codex", status: "idle", cwd: "/repo", cost: 12.34,
    createdAt: 1, updatedAt: 1, parentId: null, archived: false,
  } as never] }]);
  headerStore.setState({ model: { live: [{ id, thread: { id, environmentId: "box" } } as never], activeId: id, dormant: [] } });
  const onPick = vi.fn();
  const onOpenChange = vi.fn();
  const rowsFor = vi.fn(() => [
    { kind: "item", id: "move:remote", label: "Move to other…" },
    { kind: "sub", id: "open-on", label: "Open on", items: [{ kind: "item", id: "open-on:remote", label: "Other" }] },
  ]);
  vi.spyOn(threadMenu, "useThreadMenu").mockReturnValue({ rowsFor, onPick, onOpenChange, dialogs: null } as never);
  const view = render(<FootMenu actions={{ headerEvents: {} } as never} />);
  fireEvent.click(screen.getByLabelText("Thread menu"));
  const move = await screen.findByText("Move to other…");
  expect(screen.queryByText("$12.34")).toBeNull();
  expect(screen.getByText("Open on")).toBeTruthy();
  expect(onOpenChange).toHaveBeenCalledWith(id, true);
  fireEvent.click(move);
  expect(onPick).toHaveBeenCalledWith(id, "move:remote");
  vi.mocked(registry.holds).mockReturnValue(false);
  rowsFor.mockClear();
  view.rerender(<FootMenu actions={{ headerEvents: {} } as never} />);
  expect(rowsFor).not.toHaveBeenCalled();
});
