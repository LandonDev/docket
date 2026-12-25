import { Terminal } from "@xterm/xterm";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "../../chrome/ConfirmDialog";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { registry } from "../../lib/connection/registry";
import { servers } from "../../lib/servers";
import { serversPort } from "../../lib/serversPort";
import { serverTerminals } from "../../lib/serverTerminals";
import { FakeLink, FakeSocket, owner } from "../../test/fakeServerStream.testkit";
import { panesOf } from "./layout";
import { groupMenuRows, pickGroup, pickServer, serverRows } from "./menus";
import { castFrom } from "./parts/Terminals";
import { ServersPlace } from "./ServersPlace";
import { page, pageStore, resetPageForTest } from "./tabs";

let fake: FakeServers;
let link: FakeLink;
const onClose = vi.fn();
const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const show = async (state = sampleServers()): Promise<void> => {
  fake = new FakeServers({ state });
  render(
    <>
      <ServersPlace onClose={onClose} onToggleSidebar={() => {}} />
      <ConfirmHost />
    </>,
  );
  await settle();
};
const press = (name: string | RegExp, at: { getByRole: typeof screen.getByRole } = screen): void => void fireEvent.click(at.getByRole("button", { name }));
const list = () => within(screen.getByRole("navigation", { name: "Servers" }));
const rows = (): string[] => [...document.querySelectorAll<HTMLElement>("[data-server]")].map((el) => el.dataset.server!);
const server = (id: string) => fake.state().servers.find((s) => s.id === id)!;

beforeEach(() => {
  localStorage.clear();
  resetPageForTest();
  onClose.mockClear();
  FakeSocket.all = [];
  link = new FakeLink(() => fake);
  vi.spyOn(registry, "link").mockReturnValue(link as never);
  vi.spyOn(registry, "subscribe").mockReturnValue(() => {});
  vi.stubGlobal("WebSocket", function (url: string) {
    return new FakeSocket(fake, url);
  });
  servers.store.setState({ env: "none", state: null, linked: false, refused: null });
});
afterEach(() => {
  cleanup();
  servers.stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the list", () => {
  it("shows the groups in his order, each server's state, and finds by name, address and login", async () => {
    await show();
    expect(rows()).toEqual(["server_a", "server_b", "server_c", "server_d"]);
    expect(list().getByRole("img", { name: "Connected" })).toBeTruthy();
    const field = screen.getByRole("textbox", { name: "Find a server" });
    fireEvent.change(field, { target: { value: "198.51" } });
    await waitFor(() => expect(rows()).toEqual(["server_c"]));
    fireEvent.keyDown(field, { key: "Enter" });
    await settle();
    expect((field as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("tab", { name: "staging", selected: true })).toBeTruthy();
  });

  it("hears a server go offline and its key change, with no ask", async () => {
    await show();
    act(() => fake.drop("server_a"));
    expect(list().getByRole("button", { name: "web-1, Offline" })).toBeTruthy();
    expect(link.asked.filter((m) => m === "servers.state")).toHaveLength(1);
  });

  it("folds a group and remembers it", async () => {
    await show();
    fireEvent.click(list().getByRole("button", { name: /^Production\s*2$/ }));
    expect(rows()).toEqual(["server_c", "server_d"]);
    expect(localStorage.getItem("docket.servers.folded")).toContain("group_a");
  });

  it("drops a server on a group", async () => {
    await show();
    const data = new Map([["application/x-docket-server", "server_d"]]);
    const dataTransfer = { types: [...data.keys()], getData: (k: string) => data.get(k) ?? "", setData: () => {}, dropEffect: "", effectAllowed: "" };
    const head = document.querySelector<HTMLElement>('[data-menu-id="g:group_b"]')!;
    fireEvent.dragOver(head, { dataTransfer });
    fireEvent.drop(head, { dataTransfer });
    await settle();
    expect(server("server_d").groupId).toBe("group_b");
  });
});

describe("terminals", () => {
  it("opens one on a press, splits it, and closes the tab with the shells left running", async () => {
    await show();
    press("web-1", list());
    await settle();
    expect(screen.getByRole("group", { name: "web-1" })).toBeTruthy();
    act(() => void serversPort.run({ id: "split_right" }));
    await settle();
    expect(document.querySelectorAll("[data-pane]")).toHaveLength(2);
    press(/^Close web-1, web-1$|^Close web-1$/, within(screen.getByRole("tablist")));
    await settle();
    expect(screen.getByText("Nothing open")).toBeTruthy();
    expect(fake.state().terminals.filter((t) => t.state === "open")).toHaveLength(2);
  });

  it("asks for a password where one is wanted, and connects with it", async () => {
    const state = sampleServers();
    await show({ ...state, servers: state.servers!.map((s) => (s.id === "server_d" ? { ...s, hasPassword: false } : s)) });
    press("nas", list());
    await settle();
    fireEvent.change(screen.getByLabelText(/^Password for/), { target: { value: "s3cret" } });
    press("Sign in");
    await settle();
    expect(screen.getByRole("group", { name: "nas" })).toBeTruthy();
  });

  it("holds at a changed key until he trusts it", async () => {
    await show();
    act(() => fake.offerHostKey("server_c", "SHA256:other"));
    press("staging", list());
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("SHA256:other");
    act(() => fake.fail("server_c", null));
    press("Trust the new key");
    await settle();
    expect(screen.getByRole("group", { name: "staging" })).toBeTruthy();
  });

  it("gives the caret to the terminal at a press on its server, one in front already too", async () => {
    const caret = vi.spyOn(Terminal.prototype, "focus");
    await show();
    press("web-1", list());
    await settle();
    expect(caret).toHaveBeenCalled();
    caret.mockClear();
    press("web-1", list());
    await settle();
    expect(caret).toHaveBeenCalledOnce();
  });

  it("types in all of a tab's terminals only while he has it on, and stops on his press", async () => {
    await show();
    act(() => page.grid(["server_a", "server_b"]));
    await settle();
    const { env } = servers.store.getState();
    const [one, two] = fake.state().terminals;
    const other = vi.spyOn(serverTerminals.of(env, two!.id)!, "type");
    act(() => page.cast(true));
    expect(screen.getByText("What you type goes to both terminals")).toBeTruthy();
    const from = pageStore.getState().layout.tabs.flatMap(panesOf).find((p) => p.terminalId === one!.id)!.id;
    castFrom(env, from, "l");
    castFrom(env, from, "\u001b[I");
    expect(other.mock.calls).toEqual([["l"]]);
    press("Stop");
    expect(pageStore.getState().cast).toBeNull();
    castFrom(env, from, "x");
    expect(other).toHaveBeenCalledTimes(1);
  });
});

describe("adding and changing", () => {
  it("adds a pasted list, says why one failed, and drops it on his word", async () => {
    await show({ groups: [], servers: [], live: [], keys: [], hostKeys: [] });
    press("Add servers…");
    fireEvent.change(screen.getByLabelText("Addresses"), { target: { value: "deploy@203.0.113.50 one\ndeploy@203.0.113.51 two" } });
    fireEvent.change(await screen.findByLabelText("Password"), { target: { value: "pw" } });
    const real = fake.call.bind(fake);
    vi.spyOn(fake, "call").mockImplementation((async (c: never, s: never) => {
      const { method, params } = c as { method: string; params: { id?: string } };
      if (method === "servers.test" && fake.state().servers.find((x) => x.id === params.id)?.name === "two") fake.fail(params.id!, "unreachable");
      return real(c, s);
    }) as never);
    press("Add 2");
    await waitFor(() => expect(screen.getByText("1 of 2 connected")).toBeTruthy());
    expect(screen.getByText("Could not reach two.")).toBeTruthy();
    press("Don't keep it");
    await settle();
    expect(fake.state().servers.map((s) => s.name)).toEqual(["one"]);
  });

  it("saves a new address and tries it at once", async () => {
    await show();
    act(() => pageStore.setState({ asked: { is: "settings", serverId: "server_c" } }));
    fireEvent.change(await screen.findByLabelText("Address"), { target: { value: "198.51.100.8" } });
    press("Save and test");
    await waitFor(() => expect(screen.getByText("Connected")).toBeTruthy());
    expect(server("server_c").host).toBe("198.51.100.8");
  });

  it("closes the settings on Escape, not the page, with the focus on nothing", async () => {
    await show();
    act(() => pageStore.setState({ asked: { is: "settings", serverId: "server_c" } }));
    await screen.findByLabelText("Address");
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(pageStore.getState().asked).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("makes a group from the servers he picked", async () => {
    await show();
    act(() => pageStore.setState({ asked: { is: "group", groupId: null, serverIds: ["server_a", "server_d"] } }));
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Edge" } });
    press("Make group");
    await settle();
    const { id } = fake.state().groups.find((g) => g.name === "Edge")!;
    expect([server("server_a").groupId, server("server_d").groupId]).toEqual([id, id]);
  });
});

describe("the bodies of keys, access, the record and what waits", () => {
  it("opens the keys and the record in tabs, and a group's access from its menu", async () => {
    await show();
    press("Keys");
    await settle();
    expect(await screen.findByRole("heading", { name: "Keys" })).toBeTruthy();
    press("Record");
    await settle();
    expect(await screen.findByRole("textbox", { name: "Find in the record" })).toBeTruthy();
    const group = fake.state().groups.find((g) => g.id === "group_a")!;
    expect(groupMenuRows(group, 2).flatMap((r) => (r.kind === "item" ? r.id : []))).toContain("access");
    act(() => pickGroup(group, ["server_a", "server_b"], "access"));
    fireEvent.click(await screen.findByRole("radio", { name: /Run freely/ }));
    await waitFor(() => expect(fake.state().groups.find((g) => g.id === "group_a")!.access).toBe("free"));
  });

  it("shows a server's keys, access, links and web apps in its settings", async () => {
    await show();
    act(() => page.ask({ is: "settings", serverId: "server_a" }));
    const sheet = within(await screen.findByRole("dialog"));
    expect(await sheet.findByRole("radiogroup", { name: "Agents" })).toBeTruthy();
    expect(await sheet.findByRole("button", { name: "Install…" })).toBeTruthy();
    expect(await sheet.findByText("Can sign in to")).toBeTruthy();
    expect(await sheet.findByText("Web apps")).toBeTruthy();
  });

  it("opens a terminal inside tmux where the server has it, and the next one plain", async () => {
    await show();
    const rows = (id: string) => serverRows(fake.state(), [id]).flatMap((r) => (r.kind === "item" ? [r.id] : []));
    const has = fake.state().servers.find((s) => s.facts?.tmux)!;
    expect(rows(has.id)).toContain("tmux");
    act(() => pickServer(fake.state(), [has.id], "tmux"));
    const mine = () => fake.state().terminals.filter((t) => t.serverId === has.id).map((t) => t.tmux);
    await waitFor(() => expect(mine()).toContain(true));
    const before = mine().length;
    act(() => pickServer(fake.state(), [has.id], "new"));
    await waitFor(() => expect(mine()).toHaveLength(before + 1));
    expect(mine().at(-1)).toBe(false);
  });
  it("opens a terminal with a key lent for the servers he picks, and lends nothing to the next", async () => {
    await show();
    act(() => pickServer(fake.state(), ["server_a"], "lend"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Open" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(dialog.getByRole("checkbox", { name: "staging" }));
    press("Open", dialog);
    const mine = () => fake.state().terminals.filter((t) => t.serverId === "server_a" && t.lends);
    await waitFor(() => expect(mine().map((t) => t.lends)).toEqual([["server_c"]]));
    expect(await screen.findByText("Can sign in to")).toBeTruthy();
    act(() => page.split("right"));
    await waitFor(() => expect(panesOf(pageStore.getState().layout.tabs.at(-1)!).every((p) => p.terminalId)).toBe(true));
    expect(mine()).toHaveLength(1);
  });

  it("holds an act that waits over whatever is open, and lets it go on his press", async () => {
    await show();
    await act(async () => void (await fake.call({ method: "servers.run", params: { serverId: "server_a", command: "uptime" }, by: { who: "agent", sessionId: "t1" } })));
    const card = within(await screen.findByRole("region", { name: "Agents ask" }));
    press("Deny", card);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Agents ask" })).toBeNull());
  });

  it("compares a changed key from the server's menu, with no terminal opened", async () => {
    await show();
    act(() => fake.offerHostKey("server_c", "SHA256:other"));
    expect(serverRows(fake.state(), ["server_c"]).some((r) => r.kind === "item" && r.id === "identity")).toBe(true);
    expect(serverRows(fake.state(), ["server_a"]).some((r) => r.kind === "item" && r.id === "identity")).toBe(false);
    act(() => pickServer(fake.state(), ["server_c"], "identity"));
    expect((await screen.findByRole("dialog")).textContent).toContain("SHA256:other");
    press("Trust the new key");
    await waitFor(() => expect(fake.state().hostKeys.find((k) => k.serverId === "server_c")!.trusted.fingerprint).toBe("SHA256:other"));
  });
});

describe("what stands in the way", () => {
  it("shows bones until home answers, and why when it refuses", async () => {
    fake = new FakeServers({ state: sampleServers() });
    vi.spyOn(link, "request").mockRejectedValueOnce(new Error("servers/service-away: Servers is not answering. Docket is trying again."));
    render(<ServersPlace onClose={onClose} onToggleSidebar={() => {}} />);
    expect(document.querySelector("[data-slot=bones], [aria-busy=true]")).toBeTruthy();
    await settle();
    expect(screen.getByText("Couldn't load your servers")).toBeTruthy();
    press("Retry");
    await settle();
    expect(rows()).toHaveLength(4);
  });

  it("says the service is not set up, in the host's words", async () => {
    await show();
    act(() => servers.store.setState((s) => ({ state: { ...s.state!, service: { ...s.state!.service, state: "absent", why: "Servers is not set up on this computer." } } })));
    expect(screen.getByText("Servers is not set up on this computer")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Servers" })).toBeNull();
  });

  it("asks before an update that ends what is open", async () => {
    await show();
    press("web-1", list());
    await settle();
    act(() => servers.store.setState((s) => ({ state: { ...s.state!, service: { ...s.state!.service, updateWaits: true } } })));
    press("Update now…");
    expect(await screen.findByText(/The open terminal ends/)).toBeTruthy();
  });

  it("keeps the list while the link is down, and says so", async () => {
    await show();
    act(() => link.lose());
    expect(rows()).toHaveLength(4);
    expect(screen.getByText("The computer that keeps your servers is out of reach.")).toBeTruthy();
  });
});

it("opens the server another part of the app asked for, and its terminal", async () => {
  fake = new FakeServers({ state: sampleServers() });
  serversPort.ask({ serverId: "server_c" });
  render(<ServersPlace onClose={onClose} onToggleSidebar={() => {}} />);
  await settle();
  expect(screen.getByRole("tab", { name: "staging" })).toBeTruthy();
  const a = await fake.call({ method: "servers.terminal.open", params: { serverId: "server_a", cols: 80, rows: 24, title: "Deploy" }, by: owner });
  act(() => serversPort.ask({ serverId: "server_a", terminalId: "done" in a ? a.done.id : "" }));
  await settle();
  expect(screen.getByRole("tab", { name: "Deploy", selected: true })).toBeTruthy();
});
