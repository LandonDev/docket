// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyServersState } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { registry } from "../../lib/connection/registry";
import { servers } from "../../lib/servers";
import { serverWindows } from "../../lib/serverWindows";
import { FakeLink, owner } from "../../test/fakeServerStream.testkit";
import { activeTab, panesOf, shownTabs } from "./layout";
import { leftRunning, page, pageStore, resetPageForTest, takeCommand, titleOf } from "./tabs";

let fake: FakeServers;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
};
const layout = () => pageStore.getState().layout;
const shells = () => fake.state().terminals.filter((t) => t.state === "open");
const names = () => panesOf(activeTab(layout())!).map((p) => p.serverId);

beforeEach(async () => {
  localStorage.clear();
  resetPageForTest();
  fake = new FakeServers({ state: sampleServers() });
  const link = new FakeLink(() => fake);
  vi.spyOn(registry, "link").mockReturnValue(link as never);
  vi.spyOn(registry, "subscribe").mockReturnValue(() => {});
  servers.store.setState({ env: "none", state: null, linked: false, refused: null });
  servers.start();
  await flush();
});
afterEach(() => {
  servers.stop();
  vi.restoreAllMocks();
});

describe("a press on a server", () => {
  it("opens one shell, comes back to it, and finds it again after its tab was closed", async () => {
    page.open("server_a");
    page.open("server_a");
    await flush();
    expect(shells()).toHaveLength(1);
    page.open("server_c");
    await flush();
    page.open("server_a");
    expect(names()).toEqual(["server_a"]);
    page.close(layout().active!);
    expect(leftRunning(servers.now()!, layout(), "server_a")).toHaveLength(1);
    page.open("server_a");
    await flush();
    expect(shells()).toHaveLength(2);
    expect(layout().tabs).toHaveLength(2);
  });

  it("puts back the split he closed it with, on the shells that run still", async () => {
    page.open("server_a");
    await flush();
    page.split("right");
    await flush();
    const were = panesOf(activeTab(layout())!).map((p) => p.terminalId);
    expect(new Set(were).size).toBe(2);
    page.close(layout().active!);
    page.open("server_a");
    expect(panesOf(activeTab(layout())!).map((p) => p.terminalId)).toEqual(were);
    await flush();
    expect(shells()).toHaveLength(2);
  });

  it("starts a shell in the folder he names, and a split where the shell beside it stands", async () => {
    page.newTerminal("server_a", "/etc");
    await flush();
    page.split("right");
    await flush();
    page.split("down", "server_c");
    await flush();
    expect(shells().map((t) => t.folder)).toEqual(["/etc", "/etc", "/home/fake"]);
  });

  it("keeps one files tab a server, and opens one more in a folder he names", () => {
    page.files("server_a");
    page.files("server_a");
    page.files("server_a", "/etc");
    expect(layout().tabs.map((t) => t.kind === "files" && t.folder)).toEqual([undefined, "/etc"]);
  });

  it("says why no shell came, and tries again on his press alone", async () => {
    fake.fail("server_a", "unreachable");
    page.open("server_a");
    await flush();
    const pane = panesOf(activeTab(layout())!)[0]!;
    expect(pageStore.getState().trouble[pane.id]).toMatchObject({ code: "unreachable" });
    fake.fail("server_a", null);
    page.again(pane.id);
    await flush();
    expect(pageStore.getState().trouble).toEqual({});
    expect(panesOf(activeTab(layout())!)[0]!.terminalId).toBe(shells()[0]!.id);
  });

  it("ends a shell whose tab he closed before it came", async () => {
    page.newTerminal("server_a");
    page.close(layout().active!);
    await flush();
    expect(shells()).toHaveLength(0);
  });
});

it("tells two shells of one server apart", () => {
  const state = { servers: sampleServers().servers!, terminals: [] as never[] };
  expect(titleOf(state, "server_a")).toBe("web-1");
  expect(titleOf({ ...state, terminals: [{ serverId: "server_a", state: "open", title: "web-1" }, { serverId: "server_a", state: "open", title: "web-1 (2)" }] as never }, "server_a")).toBe("web-1 (3)");
});

it("opens many in one grid, one shell each", async () => {
  page.grid(["server_a", "server_b", "server_c"], "Three");
  await flush();
  expect(names().sort()).toEqual(["server_a", "server_b", "server_c"]);
  expect(shells()).toHaveLength(3);
  expect(activeTab(layout())).toMatchObject({ name: "Three" });
});

it("ends a shell only when told to, and closes its pane", async () => {
  page.open("server_a");
  await flush();
  await page.end(panesOf(activeTab(layout())!)[0]!.id);
  expect(shells()).toHaveLength(0);
  expect(layout().tabs).toHaveLength(0);
});

it("closes the pane of a shell ended elsewhere, and the tabs of a server he deleted", async () => {
  page.open("server_a");
  page.files("server_c");
  await flush();
  await fake.call({ method: "servers.terminal.close", params: { terminalId: shells()[0]!.id }, by: owner });
  await fake.call({ method: "servers.remove", params: { id: "server_c" }, by: owner });
  expect(layout().tabs).toEqual([]);
});

describe("typing in all at once", () => {
  const two = async (): Promise<void> => {
    page.grid(["server_a", "server_b"]);
    await flush();
    page.cast(true);
  };
  it("is one tab's, needs two panes, and ends as he leaves the tab or one pane is left", async () => {
    page.open("server_c");
    page.cast(true);
    expect(pageStore.getState().cast).toBeNull();
    await two();
    expect(pageStore.getState().cast).toBe(layout().active);
    page.activate(layout().tabs[0]!.id);
    expect(pageStore.getState().cast).toBeNull();
    page.activate(layout().tabs[1]!.id);
    expect(pageStore.getState().cast).toBeNull();
    page.cast(true);
    page.closePane(panesOf(activeTab(layout())!)[0]!.id);
    expect(pageStore.getState().cast).toBeNull();
  });
  it("is never kept", async () => {
    await two();
    expect(localStorage.getItem("docket.servers.layout")).not.toContain("cast");
  });
});

it("takes a tab out into a window and puts it back on the same shell", async () => {
  page.open("server_a");
  await flush();
  const { id } = layout().tabs[0]!;
  page.popOut({ tabId: id });
  expect(shownTabs(layout())).toEqual([]);
  expect(serverWindows.get()).toEqual([id]);
  page.putBack(id);
  expect(layout().active).toBe(id);
  expect(serverWindows.get()).toEqual([]);
  expect(shells()).toHaveLength(1);
});

it("takes the app's tab keys while it has something for them", async () => {
  expect(takeCommand({ id: "close_tab" })).toBe(false);
  page.open("server_a");
  page.open("server_c");
  await flush();
  takeCommand({ id: "split_right" });
  await flush();
  expect(names()).toEqual(["server_c", "server_c"]);
  takeCommand({ id: "close_tab" });
  expect(names()).toEqual(["server_c"]);
  takeCommand({ id: "prev_tab" });
  expect(names()).toEqual(["server_a"]);
  takeCommand({ id: "activate_tab", index: 1 });
  expect(names()).toEqual(["server_c"]);
  takeCommand({ id: "close_tab" });
  expect(layout().tabs).toHaveLength(1);
  expect(takeCommand({ id: "open_inbox" })).toBe(false);
});

describe("a host that says nothing of his servers yet", () => {
  const away = (state: "starting" | "away" | "absent") => emptyServersState({ state, why: null, build: null, updateWaits: false, startedAt: null });
  /** The page as a reload finds it: the kept tabs, and no answer so far. */
  const reload = () => {
    const kept = layout();
    servers.store.setState({ state: null });
    resetPageForTest(kept);
    return kept;
  };

  it("takes none of his kept tabs, and what ended since goes once the service answers", async () => {
    page.open("server_a");
    page.open("server_c");
    await flush();
    const full = servers.now()!;
    const kept = reload();
    servers.store.setState({ state: away("starting") });
    servers.store.setState({ state: { ...away("away"), rev: 1 } });
    expect(layout()).toBe(kept);
    const [a] = full.terminals.filter((t) => t.serverId === "server_a" && t.state === "open");
    servers.store.setState({ state: { ...full, terminals: full.terminals.filter((t) => t.id !== a!.id) } });
    expect(layout().tabs.flatMap(panesOf).map((p) => p.serverId)).toEqual(["server_c"]);
  });

  it("takes none of the tabs he has open when it starts again", async () => {
    page.open("server_a");
    await flush();
    const full = servers.now()!;
    const open = layout();
    servers.store.setState({ state: away("absent") });
    servers.store.setState({ state: { ...full, rev: full.rev + 1 } });
    expect(layout()).toBe(open);
    servers.store.setState({ state: { ...full, rev: full.rev + 2, servers: full.servers.filter((s) => s.id !== "server_a"), terminals: [] } });
    expect(layout().tabs).toEqual([]);
  });

  it("keeps the tab of a server reached from a computer that is away", async () => {
    page.open("server_a");
    await flush();
    const full = servers.now()!;
    reload();
    servers.store.setState({ state: { ...full, terminals: [], servers: full.servers.map((s) => (s.id === "server_a" ? { ...s, reachFrom: "env_mac" } : s)) } });
    expect(layout().tabs).toHaveLength(1);
  });
});
