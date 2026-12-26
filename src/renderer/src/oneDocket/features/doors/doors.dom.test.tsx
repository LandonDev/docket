// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { emptyAccounts } from "@server/shared/accounts";
import { headerStore, initialHeaderState } from "../../../stores/header";
import * as threadMenu from "../../../chrome/useThreadMenu";
import { FootMenu } from "./FootMenu";
import * as signIn from "../../../chrome/SignInRow";
import * as update from "../../../chrome/UpdateRow";
import * as away from "../../../lib/away";
import { noteBootResume, resetBootResume } from "../../../lib/bootResume";
import { registry } from "../../../lib/connection";
import { IDLE_STATUS } from "../../../lib/connection/types";
import { sessionStore } from "../../../lib/tcserver/store";
import { limitStripChunk, menuChunk } from "../../../surfaces/chunks";
import { warmMenus } from "../../../chrome/menuRows";
import { tooltipChunk, warmTooltips } from "../../../components/ui/tooltip";
import { IS_MAC } from "../../../lib/platform";
import * as watchers from "../../../lib/videoWatchers";
import * as accounts from "../../../stores/accounts";
import type { FramePorts } from "../../ports";
import type { MenuRow } from "../../../chrome/menuRows";
import type { ProjectMeta, SessionMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { workspaceIdentity } from "../../identity";
import { projectRows } from "./Projects";
import * as updateStore from "../../../lib/updateStore";
import { shell } from "../../../stores/shell";
import { resetClosed } from "./closed";
import { workspaceLayout } from "../layout";
import { Notices } from "./Notices";
import { StatusLine } from "../footer/StatusLine";
import { LineUsage } from "../footer/Usage";
import { FIFTEEN_CLAUDE, madeShape, TWO_CODEX } from "../footer/usageShape.fixtures";
import { navigationRows, withClear } from "./ThreadActions";
import { doorKey } from "./shortcut";
import { asWebPage } from "../../../test/webMode";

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

it("puts the existing Away switch and usage per provider on the status line", async () => {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  vi.spyOn(away, "startAway").mockImplementation(() => {});
  const toggle = vi.spyOn(away, "toggleAway").mockImplementation(() => {});
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  const snapshot = emptyAccounts();
  snapshot.providers.claude.profiles = [{ name: "personal", email: "", createdAt: 1, active: true }];
  vi.spyOn(accounts.accountsStore, "all").mockReturnValue(new Map([["local", { snapshot, loaded: true }]]) as never);
  render(<StatusLine ports={ports} />);
  fireEvent.click(screen.getByRole("switch"));
  expect(toggle).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /Claude usage/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  expect((await screen.findByRole("dialog", { name: "Usage" })).textContent).toContain("Claude");
});

it("closes the Usage view with its line, so it does not come back open by itself", async () => {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  const snapshot = emptyAccounts();
  snapshot.providers.claude.profiles = [{ name: "personal", email: "", createdAt: 1, active: true }];
  const read = vi.spyOn(accounts.accountsStore, "all").mockReturnValue(new Map([["local", { snapshot, loaded: true }]]) as never);
  const view = render(<LineUsage />);
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  await screen.findByRole("dialog", { name: "Usage" });
  read.mockReturnValue(new Map([["local", { snapshot: emptyAccounts(), loaded: true }]]) as never);
  view.rerender(<LineUsage />);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Usage" })).toBeNull());
  read.mockReturnValue(new Map([["local", { snapshot, loaded: true }]]) as never);
  view.rerender(<LineUsage />);
  expect(screen.getByRole("button", { name: "Usage" })).toBeTruthy();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(screen.queryByRole("dialog", { name: "Usage" })).toBeNull();
});

it("opens Settings at AI accounts from the Usage view's foot and closes the view", async () => {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  const openSettings = vi.spyOn(shell, "openSettings").mockImplementation(() => {});
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  const snapshot = emptyAccounts();
  snapshot.providers.claude.profiles = [{ name: "personal", email: "", createdAt: 1, active: true }];
  vi.spyOn(accounts.accountsStore, "all").mockReturnValue(new Map([["local", { snapshot, loaded: true }]]) as never);
  render(<StatusLine ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  const view = await screen.findByRole("dialog", { name: "Usage" });
  const manage = screen.getByRole("button", { name: "Manage accounts" });
  // The way out is the view's last word, after every meter, and the view's scroller, not the button, takes the focus
  // on open, so the keys scroll the view.
  expect(view.lastElementChild!.contains(manage)).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(view.querySelector("[data-usage-scroll]")));
  // The keyboard reaches it: the list holding the focus is no tab stop, and the button is the view's one stop after it.
  expect([...view.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex]")].filter(el => el.tabIndex >= 0)).toEqual([manage]);
  // Escape closes the view and hands the focus back to the line, as it always did.
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Usage" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Usage" })));
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  const again = await screen.findByRole("dialog", { name: "Usage" });
  await waitFor(() => expect(document.activeElement).toBe(again.querySelector("[data-usage-scroll]")));
  fireEvent.click(screen.getByRole("button", { name: "Manage accounts" }));
  expect(openSettings).toHaveBeenCalledExactlyOnceWith("accounts");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Usage" })).toBeNull());
  // Settings is in front now: the focus does not go back to the line, whose tip would cover it.
  expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Usage" }));
  cleanup();
  // The web page draws no AI accounts page, so its Usage view has no way there.
  const restore = asWebPage();
  try {
    render(<StatusLine ports={ports} />);
    fireEvent.click(screen.getByRole("button", { name: "Usage" }));
    await screen.findByRole("dialog", { name: "Usage" });
    expect(screen.queryByRole("button", { name: "Manage accounts" })).toBeNull();
  } finally {
    restore();
  }
});

/** The usage on `computers`, with these threads at work on the first. */
async function usageOn(computers: Record<string, ReturnType<typeof madeShape>>, threads: object[] = []) {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as never);
  vi.spyOn(away, "startAway").mockImplementation(() => {});
  await Promise.all([menuChunk.load(), tooltipChunk.load()]);
  warmTooltips();
  warmMenus();
  const states = new Map(Object.entries(computers).map(([id, snapshot]) => [id, { snapshot, loaded: true }]));
  vi.spyOn(accounts.accountsStore, "all").mockReturnValue(states as never);
  sessionStore.hydrate([{ environmentId: Object.keys(computers)[0]!, sessions: threads.map((over, at) => ({
    id: "t" + at, title: "t" + at, cwd: "/repo", parentId: null, archived: false, createdAt: 1, updatedAt: 1,
    provider: "claude", model: "claude-opus-5-6", status: "running", account: "claude-01", ...over,
  }) as never) }]);
  const view = render(<StatusLine ports={ports} />);
  return { view, door: view.container.querySelector<HTMLElement>("[data-usage-line]")! };
}
const sums = (root: Element) => [...root.querySelectorAll("[data-sum]")].map(el => el.textContent);

it("draws one bar per provider that adds every account up once over the computers, and names no account or model", async () => {
  const now = Date.now();
  const both = { claude: FIFTEEN_CLAUDE, codex: TWO_CODEX };
  const { door } = await usageOn({ local: madeShape(now, both), far: madeShape(now - 1000, both) });
  expect(sums(door)).toEqual(["896% of 1450%", "21% of 120%"]);
  expect(door.textContent).not.toMatch(/claude-|codex-|Fable|Opus/);
  expect(door.querySelector(".text-warning")).toBeNull();
  expect(door.getAttribute("aria-label")).toMatch(/^Usage: Claude, 896% of 1450% used, next refill .+\. Codex, 21% of 120% used, next refill in 2d$/);
  fireEvent.click(door);
  const view = await screen.findByRole("dialog", { name: "Usage" });
  expect([...view.querySelectorAll("[data-usage]")].map(el => el.getAttribute("data-usage"))).toEqual(["claude", "codex"]);
  const claude = view.querySelector('[data-usage="claude"]')!;
  expect(claude.querySelectorAll("[data-part]")).toHaveLength(15);
  expect([...claude.querySelectorAll("[data-window]")].map(el => el.getAttribute("data-window"))).toEqual(["5h", "Fable"]);
  expect(claude.querySelector('[data-window="Fable"]')!.textContent).toContain("1002% of 1450%");
});

it("says the same whatever threads run: two Opus versions and a Codex thread at work move nothing", async () => {
  const shape = madeShape(Date.now(), { claude: FIFTEEN_CLAUDE, codex: TWO_CODEX });
  const said = async (threads: object[]) => {
    const { view, door } = await usageOn({ local: shape }, threads);
    fireEvent.click(door);
    const words = [door.textContent, (await screen.findByRole("dialog", { name: "Usage" })).textContent];
    view.unmount();
    cleanup();
    return words;
  };
  const rest = await said([]);
  expect(await said([{ model: "claude-opus-5-6" }, { model: "claude-opus-5-5", account: "claude-06" }, { provider: "codex", model: "gpt-6.3-astra", account: "codex-01" }])).toEqual(rest);
  expect(rest.join()).not.toMatch(/Opus|Astra/);
});

it("walks a bar's accounts with the arrow keys from one tab stop, each named with its plan, its use and its reset", async () => {
  const { door } = await usageOn({ local: madeShape(Date.now(), { claude: FIFTEEN_CLAUDE }) });
  fireEvent.click(door);
  const view = await screen.findByRole("dialog", { name: "Usage" });
  const parts = () => [...view.querySelectorAll<HTMLElement>("[data-part]")];
  const stops = () => parts().filter(part => part.tabIndex === 0);
  expect(stops()).toEqual([parts()[0]]);
  act(() => parts()[0]!.focus());
  await waitFor(() => expect(document.activeElement).toBe(parts()[0]));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(document.activeElement).toBe(parts()[1]);
  expect(stops()).toEqual([parts()[1]]);
  expect(parts()[1]!.getAttribute("aria-label")).toBe("claude-02, Max 20x, 46% used, resets in 1d");
  fireEvent.keyDown(document.activeElement!, { key: "End" });
  // The half-price plan is half as long, and last.
  expect(parts()[14]!.getAttribute("aria-label")).toMatch(/^claude-15, Max 5x, 46% used/);
  expect([parts()[0]!.style.flexGrow, parts()[14]!.style.flexGrow]).toEqual(["1", "0.5"]);
});

it("says a provider is out, on the line and in the view, once every account is spent", async () => {
  const spent = FIFTEEN_CLAUDE.map(row => ({ ...row, used: { ...row.used, Weekly: 100 } }));
  const { door } = await usageOn({ local: madeShape(Date.now(), { claude: spent, codex: TWO_CODEX }) });
  expect(sums(door)).toEqual(["1450% of 1450%", "21% of 120%"]);
  expect(door.querySelector('[data-provider="claude"]')!.className).toContain("text-warning");
  expect(door.querySelector('[data-provider="codex"]')!.className).not.toContain("text-warning");
  expect(door.querySelector("[data-out]")!.textContent).toMatch(/^Out, next refill \d{1,2}:\d{2} [AP]M$/);
  fireEvent.click(door);
  const claude = (await screen.findByRole("dialog", { name: "Usage" })).querySelector('[data-usage="claude"]')!;
  expect(claude.textContent!.match(/next refill/gi)).toHaveLength(1);
});

it("leaves out a computer whose link is down while another is up, and folds past three providers to two and a count", async () => {
  const now = Date.now();
  const down = { transport: "closed", attempts: 1 } as never;
  vi.spyOn(registry, "statusOf").mockImplementation(id => (id === "far" ? down : IDLE_STATUS));
  const one = [{ name: "a", used: { Weekly: 10 } }];
  const { door } = await usageOn({ local: madeShape(now, { claude: one, codex: one, muse: one, antigravity: one }), far: madeShape(now, { claude: [{ name: "gone", used: { Weekly: 90 } }] }) });
  expect(sums(door)).toEqual(["10% of 100%", "10% of 100%"]);
  expect(door.querySelector("[data-more]")!.textContent).toBe("+2");
});

it("keeps the word Usage while no account has been read, and says so in the view", async () => {
  const { view } = await usageOn({ local: madeShape(Date.now(), { claude: [{ name: "a", unread: true }] }) });
  fireEvent.click(view.getByRole("button", { name: "Usage" }));
  expect((await screen.findByRole("dialog", { name: "Usage" })).textContent).toContain("No usage reported yet");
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

it("puts Clear first in a thread's menu, parted from its verbs, and only for a need he may put away", () => {
  const rows = [{ kind: "item" as const, id: "rename", label: "Rename" }];
  expect(withClear(rows, null)).toBe(rows);
  expect(withClear(rows)).toBe(rows);
  const made = navigationRows(withClear(rows, [{ ref: { host: "box", sessionId: "s1" }, own: "waiting" }]));
  expect(made.map(row => row.kind === "item" ? row.id : row.kind)).toEqual(["clear-need", "sep", "rename"]);
  expect(made[0]).toMatchObject({ kind: "item", label: "Clear Needs you" });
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

// The footer menu's rows for one repo: its checkout on the box, and the projects given.
function repoMenu(projects: Partial<ProjectMeta>[], opts: { caps?: string[]; threads?: Partial<SessionMeta>[]; active?: string; git?: boolean } = {}) {
  const repo = { environmentId: "box", name: "Source", id: "r", path: "/src", git: opts.git ?? true } as WorkspaceMeta;
  const identity = workspaceIdentity({ primary: "mac", box: "box", ownOrder: [], workOn: new Set(), reachable: new Set(["box"]), workspaces: [repo], links: [] });
  const catalog = projects.map(p => ({ environmentId: "box", workspaceId: "r", cwd: "/src", mode: "local", linkId: null, ...p }) as ProjectMeta);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces: [repo], projects: catalog });
  vi.spyOn(registry, "link").mockReturnValue({ connected: true } as ReturnType<typeof registry.link>);
  if (opts.caps) vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { key: { id: "k" }, caps: opts.caps } } as never);
  vi.spyOn(sessionStore, "metas").mockReturnValue((opts.threads ?? []) as SessionMeta[]);
  const show = vi.fn();
  return { ...projectRows(identity, identity.tabs[0].key, opts.active, show), show, repo };
}
const labels = (rows: readonly MenuRow[]) => rows.map(r => r.kind === "sep" ? "-" : "label" in r ? r.label : "");
const under = (rows: readonly MenuRow[], ...path: string[]): MenuRow[] => path.reduce((at, label) => {
  const next = at.find(r => r.kind === "sub" && r.label === label);
  if (next?.kind !== "sub") throw Error("No submenu " + label);
  return next.items;
}, rows as MenuRow[]);
const press = (menu: { pick(id: string): void }, rows: readonly MenuRow[], label: string) => {
  const row = rows.find(r => r.kind === "item" && r.label === label);
  if (row?.kind !== "item") throw Error("No row " + label);
  menu.pick(row.id);
};

const ACTS = ["Pause all…", "Resume all", "Stop all…"];

it("puts a tab of one repo's rows straight under Manage, with nothing that names, makes, archives or deletes a row under it", () => {
  const tree = { mode: "worktree" as const, branch: "b" };
  const menu = repoMenu([
    { id: "a", name: "Alpha", createdAt: 1 }, { id: "b", name: "Beta", createdAt: 2 }, { id: "z", name: "Old", archived: true },
    { id: "f", name: "Fix the parser", cwd: "/trees/parser", ...tree }, { id: "x", name: "Gone", cwd: "/trees/gone", archived: true, ...tree },
  ]);
  expect(labels(menu.rows)).toEqual(["Manage"]);
  expect(labels(under(menu.rows, "Manage"))).toEqual(["Settings", "Preamble…", "-", ...ACTS]);
  expect(JSON.stringify(menu.rows)).not.toMatch(/Source|Alpha|Beta|Old|parser|Gone|folder|Archive|Delete|Project/);
  // No thread says otherwise: the oldest root row is the repo's.
  press(menu, under(menu.rows, "Manage"), "Settings");
  expect(menu.show.mock.calls[0][0]).toMatchObject({ kind: "settings", project: { id: "a" }, workspace: menu.repo });
});

it("takes the row of the thread he stands in for the repo's own", () => {
  const menu = repoMenu([{ id: "a", name: "Alpha", createdAt: 1 }, { id: "c", name: "Gamma", createdAt: 3 }],
    { active: "t", threads: [{ id: "t", environmentId: "box", projectId: "c", createdAt: 9 }] });
  press(menu, under(menu.rows, "Manage"), "Preamble…");
  expect(menu.show.mock.calls[0][0]).toMatchObject({ kind: "preamble", project: { id: "c" } });
});

it("pauses and stops every thread of the repo, whatever row it is filed in", async () => {
  const batch = await import("../../../lib/threadBatch");
  const request = vi.spyOn(batch, "requestThreadBatch").mockResolvedValue(undefined);
  const menu = repoMenu([{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }, { id: "f", name: "Tree", cwd: "/trees/f", mode: "worktree" }, { id: "z", name: "Old", archived: true }]);
  press(menu, under(menu.rows, "Manage"), "Stop all…");
  expect(request.mock.calls[0]![1]).toEqual({ kind: "projects", ids: ["a", "b", "f"], name: "Source" });
});

it("gives a window that may change nothing no rows, and one that may only operate no settings", () => {
  const projects = [{ id: "a", name: "Alpha" }, { id: "f", name: "Tree", cwd: "/trees/f", mode: "worktree" as const }];
  expect(repoMenu(projects, { caps: ["read"] }).rows).toEqual([]);
  expect(labels(under(repoMenu(projects, { caps: ["read", "operate"] }).rows, "Manage"))).toEqual(ACTS);
});

it("holds a tab of several repos under one Manage row: a submenu a repo and no more", () => {
  const repos = [
    { environmentId: "box", name: "Source", id: "r", path: "/src", git: true }, { environmentId: "box", name: "Site", id: "s", path: "/site", git: true },
    { environmentId: "mac", name: "Lab", id: "w", path: "/lab", kind: "work" },
  ] as WorkspaceMeta[];
  const link = { madeAt: 1, workHost: "mac", workWorkspaceId: "w", workSector: null, workName: "Lab", codeHost: "box", codeLinkId: null };
  const identity = workspaceIdentity({
    primary: "mac", box: "box", ownOrder: [], workOn: new Set(["mac"]), reachable: new Set(["mac", "box"]), workspaces: repos,
    links: [{ ...link, id: "l1", codeWorkspaceId: "r", codeName: "Source" }, { ...link, id: "l2", codeWorkspaceId: "s", codeName: "Site" }],
  });
  const at = (id: string, workspaceId: string, cwd: string, createdAt = 1) =>
    ({ environmentId: "box", id, name: id, workspaceId, cwd, mode: "local", linkId: null, createdAt }) as ProjectMeta;
  const projects = [at("a", "r", "/src"), at("b", "r", "/src", 2), at("f", "r", "/trees/f"), at("c", "s", "/site"), at("g", "s", "/trees/g")];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces: repos, projects });
  vi.spyOn(registry, "link").mockReturnValue({ connected: true } as ReturnType<typeof registry.link>);
  vi.spyOn(sessionStore, "metas").mockReturnValue([]);
  const { rows } = projectRows(identity, identity.tabs.find(t => t.code.length === 2)!.key, undefined, vi.fn());
  expect(labels(rows)).toEqual(["Manage"]);
  expect(labels(under(rows, "Manage"))).toEqual(["Source", "Site"]);
  expect(labels(under(rows, "Manage", "Source"))).toEqual(["Settings", "Preamble…", "-", ...ACTS]);
});

it("offers nothing for a repo with no row yet", () => {
  expect(repoMenu([]).rows).toEqual([]);
});

// The pane's own strip gives way while the status line holds the thread's menu (doors.css).
const strip = () => getComputedStyle(document.querySelector(".app-shell button")!).display !== "none";
const withSheet = () => {
  const sheet = document.head.appendChild(document.createElement("style"));
  sheet.textContent = readFileSync(__dirname + "/doors.css", "utf8");
  onTestFinished(() => sheet.remove());
};
const footed = (first: boolean, second = false, line = "one-status") => (
  <div className="one-window">
    <div className="app-shell"><div data-strip-region=""><button aria-label="Thread menu" /></div></div>
    <footer className={line}>
      {first && <FootMenu key="first" actions={{ headerEvents: {} } as never} />}
      {second && <FootMenu key="second" actions={{ headerEvents: {} } as never} />}
    </footer>
  </div>
);

it("hides the pane's Thread menu while the status line holds one, and shows it when that goes", () => {
  withSheet();
  const view = render(footed(true));
  expect(strip()).toBe(false);
  // The next one may come a commit before this one goes.
  view.rerender(footed(true, true));
  view.rerender(footed(false, true));
  expect(strip()).toBe(false);
  view.rerender(footed(false));
  expect(strip()).toBe(true);
});

it("a menu outside the status line hides nothing", () => {
  withSheet();
  render(footed(true, false, "elsewhere"));
  expect(strip()).toBe(true);
});
