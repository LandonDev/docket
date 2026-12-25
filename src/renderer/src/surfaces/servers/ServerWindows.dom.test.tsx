import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { registry } from "../../lib/connection/registry";
import { servers } from "../../lib/servers";
import { serversPort } from "../../lib/serversPort";
import { terminalFinders } from "../../lib/serverTerminals";
import { serverWindows } from "../../lib/serverWindows";
import { FakeLink, FakeSocket } from "../../test/fakeServerStream.testkit";
import { activeTab, panesOf } from "./layout";
import { ServerWindows } from "./ServerWindows";
import { page, pageStore, resetPageForTest, takeCommand } from "./tabs";

let fake: FakeServers;
const onBack = vi.fn();
const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const layout = () => pageStore.getState().layout;
const open = () => fake.state().terminals.filter((t) => t.state === "open").length;

/** A window.open stand-in: a real document of its own, as the child window's is. */
function child() {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const w = frame.contentWindow!;
  const at = { w, focused: true, close: vi.spyOn(w, "close").mockImplementation(() => {}), focus: vi.spyOn(w, "focus").mockImplementation(() => {}) };
  vi.spyOn(w.document, "hasFocus").mockImplementation(() => at.focused);
  return at;
}
const run = (id: string): boolean => {
  let took = false;
  act(() => void (took = serversPort.run({ id } as never)));
  return took;
};

beforeEach(async () => {
  localStorage.clear();
  resetPageForTest();
  onBack.mockClear();
  FakeSocket.all = [];
  fake = new FakeServers({ state: sampleServers() });
  vi.spyOn(registry, "link").mockReturnValue(new FakeLink(() => fake) as never);
  vi.spyOn(registry, "subscribe").mockReturnValue(() => {});
  vi.stubGlobal("WebSocket", function (url: string) {
    return new FakeSocket(fake, url);
  });
  servers.store.setState({ env: "none", state: null, linked: false, refused: null });
  servers.start();
  render(<ServerWindows onBack={onBack} />);
  await settle();
});
afterEach(() => {
  cleanup();
  for (const frame of document.querySelectorAll("iframe")) frame.remove();
  servers.stop();
  serversPort.set(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function out() {
  const at = child();
  const asked = vi.spyOn(window, "open").mockReturnValue(at.w);
  act(() => page.open("server_a"));
  await settle();
  const { id } = layout().tabs[0]!;
  act(() => page.popOut({ tabId: id }));
  await settle();
  return { ...at, at, id, asked, body: within(at.w.document.body) };
}

it("stands a tab in a window of its own on the same shell, and puts it back", async () => {
  const w = await out();
  expect(w.asked).toHaveBeenCalledWith("about:blank", `tc-server-${w.id}`, "");
  expect(w.w.document.title).toBe("web-1");
  expect(w.body.getByRole("group", { name: "web-1" })).toBeTruthy();
  act(() => w.body.getByRole("button", { name: "Put back" }).click());
  expect(w.close).toHaveBeenCalled();
  expect(onBack).toHaveBeenCalled();
  expect(activeTab(layout())?.id).toBe(w.id);
  expect(open()).toBe(1);
});

it("leaves the shell running when he closes the window, and finds it again on the server's press", async () => {
  const w = await out();
  const { terminalId } = panesOf(layout().tabs[0]!)[0]!;
  act(() => void w.w.dispatchEvent(new Event("pagehide")));
  expect(layout().tabs).toEqual([]);
  expect(serverWindows.get()).toEqual([]);
  expect(open()).toBe(1);
  act(() => page.open("server_a"));
  expect(panesOf(layout().tabs[0]!)[0]!.terminalId).toBe(terminalId);
});

it("keeps the tab when the page itself reloads", async () => {
  const w = await out();
  act(() => void window.dispatchEvent(new Event("pagehide")));
  act(() => void w.w.dispatchEvent(new Event("pagehide")));
  expect(w.close).toHaveBeenCalled();
  expect(layout().tabs).toHaveLength(1);
});

it("brings the window forward on a press on its server", async () => {
  const w = await out();
  act(() => page.open("server_a"));
  expect(w.focus).toHaveBeenCalled();
  expect(open()).toBe(1);
});

it("runs the app's tab keys on the window he is in, and leaves the page's tabs alone", async () => {
  const w = await out();
  act(() => page.open("server_c"));
  await settle();
  const { active } = layout();
  serversPort.set(takeCommand);
  const find = vi.fn();
  const pane = panesOf(layout().tabs.find((t) => t.id === w.id)!)[0]!;
  terminalFinders.add(pane.terminalId!, find);
  expect(run("find")).toBe(true);
  expect(find).toHaveBeenCalledTimes(1);
  expect(run("next_tab")).toBe(true);
  expect(run("split_right")).toBe(true);
  await settle();
  const mine = () => layout().tabs.find((t) => t.id === w.id);
  expect(panesOf(mine()!)).toHaveLength(2);
  run("close_tab");
  expect(panesOf(mine()!)).toHaveLength(1);
  expect(layout().active).toBe(active);
  const front = vi.spyOn(window, "focus").mockImplementation(() => {});
  expect(run("open_inbox")).toBe(false);
  expect(front).toHaveBeenCalled();
  run("close_tab");
  expect(mine()).toBeUndefined();
  w.at.focused = false;
  expect(run("next_tab")).toBe(true);
  expect(layout().tabs).toHaveLength(1);
});

it("opens a server straight into a window, the page left on the tab it had", async () => {
  const at = child();
  vi.spyOn(window, "open").mockReturnValue(at.w);
  act(() => page.open("server_c"));
  act(() => page.open("server_d"));
  act(() => page.activate(layout().tabs[0]!.id));
  const { active } = layout();
  act(() => page.popNew("server_a"));
  await settle();
  expect(layout().active).toBe(active);
  expect(at.w.document.title).toBe("web-1");
});
