// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import type { ServerUse } from "@shared/servers/used";
import { registry } from "../../lib/connection/registry";
import type { Block } from "../../lib/session";
import { newTerminal, openServerNamed } from "../../lib/serverBeside";
import { servers } from "../../lib/servers";
import { sessionStore } from "../../lib/tcserver/store";
import type { SessionMeta } from "../../lib/tcserver/types";
import { seatOf, SERVER_DRAG, setSeat } from "../../lib/threadServers";
import { FakeLink, FakeSocket } from "../../test/fakeServerStream.testkit";
import { ActionRow } from "../transcript/ActionRow";
import { TranscriptSessionContext } from "../transcriptSession";
import { ServerDropLayer, useServerDrop } from "./serverDrop";
import { ThreadSeat, threadServersChunk } from "./ThreadSeat";

/** A server beside a code thread (docs/agents/servers.md "9. Terminals in threads"), over the fake Servers service. */
let fake: FakeServers;
let asked: [string, unknown][];
let wide = 1200;
/** the window's link to its host: the service's calls, the thread's own `session.server`, and the pushes */
class WindowLink extends FakeLink {
  onPush = (fn: (push: { push: string }) => void): (() => void) => fake.onPush(fn as never);
  onClose = (): (() => void) => () => {};
  async request<T>(method: string, params?: unknown): Promise<T> {
    asked.push([method, params]);
    if (method.startsWith("servers.")) return super.request<T>(method, params);
    if (method === "session.server") {
      const { sessionId, serverId } = params as { sessionId: string; serverId: string };
      push(sessionId, [...(sessionStore.metaOf(sessionId)?.servers ?? []), { id: serverId, made: [] }]);
    }
    return null as T;
  }
}
const push = (id: string, used: ServerUse[], over: Partial<SessionMeta> = {}): void =>
  sessionStore.injectPush({ push: "session", session: { id, parentId: null, provider: "claude", model: "m", permission: "edits", title: id, cwd: "/r", environmentId: "local", archived: false, status: "running", createdAt: 0, servers: used, ...over } as unknown as SessionMeta }, "local");
const settle = (ms = 80): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const agent = async (sessionId: string, method: "servers.run" | "servers.terminal.open", params: object): Promise<string> => {
  const a = await fake.call({ method, params: { sessionId, ...params } as never, by: { who: "agent", sessionId } });
  return (a as { done: { id: string } }).done.id;
};
const seat = () => render(<ThreadSeat sessionId="t1"><div data-chat /></ThreadSeat>);
const tabs = (list: string): string[] => screen.queryByRole("tablist", { name: list }) ? [...screen.getByRole("tablist", { name: list }).querySelectorAll('[role="tab"]')].map((t) => t.textContent ?? "") : [];
const names = (id: string): string => fake.state().servers.find((s) => s.id === id)!.name;

beforeEach(async () => {
  asked = [];
  wide = 1200;
  FakeSocket.all = [];
  const state = sampleServers();
  // the agent may act on every one of them here: what Ask does is tested where it is judged
  fake = new FakeServers({ state: { ...state, terminals: [], runs: [], waits: [], servers: state.servers.map((s) => ({ ...s, access: "free" as const })) } });
  const link = new WindowLink(() => fake);
  vi.spyOn(registry, "link").mockReturnValue(link as never);
  vi.spyOn(registry, "linkOf").mockReturnValue(link as never);
  vi.spyOn(registry, "statusOf").mockReturnValue({ lastHello: { environmentId: "env_home", caps: ["admin"] } } as never);
  vi.stubGlobal("WebSocket", function (url: string) {
    return new FakeSocket(fake, url);
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, wide, 800));
  await threadServersChunk.load();
  push("t1", []);
  await settle();
});
afterEach(async () => {
  cleanup();
  servers.stop();
  servers.store.setState({ state: null, refused: null });
  sessionStore.reset();
  localStorage.clear();
  setSeat("t1", { server: null, closed: [], over: false });
  await settle(1_600);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a server beside a thread", () => {
  it("asks nothing and draws only the thread for one that used none, and opens at an agent's first use without its focus", async () => {
    const { container } = seat();
    expect(asked).toEqual([]);
    expect(container.querySelector("[data-server-pane]")).toBeNull();
    const chat = container.querySelector("[data-chat]");
    const run = await agent("t1", "servers.run", { serverId: "server_a", command: "whoami" });
    act(() => push("t1", [{ id: "server_a", made: [run] }]));
    await waitFor(() => expect(tabs("Servers in this thread")).toEqual([names("server_a")]));
    await waitFor(() => expect(screen.getByRole("group", { name: `Commands on ${names("server_a")}` })).toBeTruthy());
    expect(container.querySelector("[data-chat]")).toBe(chat);
    expect(document.activeElement).toBe(document.body);
  });

  it("gives each agent's shell a tab of its own, named for it, and a server he closed stays closed", async () => {
    const mine = await agent("t1", "servers.terminal.open", { serverId: "server_a", cols: 80, rows: 24, title: "bash" });
    const kid = await agent("t1", "servers.terminal.open", { serverId: "server_a", cols: 80, rows: 24, title: "bash" });
    act(() => {
      push("kid", [{ id: "server_a", made: [kid] }], { parentId: "t1", title: "Read the logs" });
      push("t1", [{ id: "server_a", made: [mine] }]);
    });
    seat();
    await waitFor(() => expect(tabs(`On ${names("server_a")}`)).toEqual(["bash", "Read the logs"]));
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Close ${names("server_a")}` }));
    expect(document.querySelector("[data-server-pane]")).toBeNull();
    act(() => push("t1", [{ id: "server_a", made: [mine, "run_9"] }]));
    await settle();
    expect(document.querySelector("[data-server-pane]")).toBeNull();
    // closing ends nothing there
    expect(fake.state().terminals.filter((t) => t.state === "open")).toHaveLength(2);
  });

  it("leaves a narrow row to the thread until he opens the server himself, and gives the thread back", async () => {
    wide = 500;
    act(() => push("t1", [{ id: "server_a", made: [] }]));
    const { container } = seat();
    await settle();
    expect(container.querySelector("[data-server-pane]")).toBeNull();
    await act(() => openServerNamed("t1", names("server_a")));
    await waitFor(() => expect(container.querySelector("[data-server-pane]")).toBeTruthy());
    expect(container.querySelector("[data-server-thread]")?.hasAttribute("inert")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Thread" }));
    expect(container.querySelector("[data-server-pane]")).toBeNull();
    expect(seatOf("t1").closed).toEqual([]);
  });

  it("opens a server he names with a shell of the thread's, so its agent can use the same one", async () => {
    seat();
    await act(() => openServerNamed("t1", "server_a"));
    await settle();
    expect(asked.filter(([m]) => m === "session.server")).toEqual([["session.server", { sessionId: "t1", serverId: "server_a", title: names("server_a") }]]);
    expect(fake.state().terminals.map((t) => [t.serverId, t.sessionId, t.openedBy.who])).toEqual([["server_a", "t1", "owner"]]);
    await waitFor(() => expect(tabs("Servers in this thread")).toEqual([names("server_a")]));
    await act(() => newTerminal("t1", "server_a"));
    await settle();
    expect(tabs(`On ${names("server_a")}`)).toHaveLength(2);
  });

  it("opens a server dropped on the thread, and leaves any other drop to the composer", async () => {
    function Row() {
      const [row, setRow] = useState<HTMLElement | null>(null);
      return (
        <div ref={setRow}>
          <ThreadSeat sessionId="t1">
            <div data-chat />
          </ThreadSeat>
          {useServerDrop(row, "t1") ? <ServerDropLayer /> : null}
        </div>
      );
    }
    const { container } = render(<Row />);
    const chat = container.querySelector("[data-chat]")!;
    const drag = (type: string, id: string) => ({ dataTransfer: { types: [type], getData: () => id, dropEffect: "none" } });
    expect(fireEvent.dragOver(chat, drag("Files", ""))).toBe(true);
    expect(screen.queryByText("Drop to open")).toBeNull();
    fireEvent.dragOver(chat, drag(SERVER_DRAG, "server_a"));
    expect(screen.getByText("Drop to open")).toBeTruthy();
    fireEvent.drop(chat, drag(SERVER_DRAG, "server_a"));
    expect(screen.queryByText("Drop to open")).toBeNull();
    await waitFor(() => expect(tabs("Servers in this thread")).toEqual([names("server_a")]));
  });

  it("opens the place of a transcript step: the command it ran, on the server it names", async () => {
    const first = await agent("t1", "servers.run", { serverId: "server_a", command: "uptime" });
    await agent("t1", "servers.terminal.open", { serverId: "server_a", cols: 80, rows: 24 });
    act(() => push("t1", [{ id: "server_a", made: [first] }]));
    seat();
    const name = names("server_a");
    const step = { id: "b1", role: "tool", text: "", tool: { name: "mcp__app__server_run", status: "completed", input: { on: [name], command: "uptime" }, detail: "ok" } } as unknown as Block;
    render(<TranscriptSessionContext.Provider value="t1"><ActionRow block={step} /></TranscriptSessionContext.Provider>);
    // the row says what ran and where, and opens its own record; the server's name opens the terminal
    expect(screen.getByRole("button", { name: `Ran uptime on ${name}` })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: `Open ${name} here` }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Commands" }).getAttribute("aria-selected")).toBe("true"));
    expect(fake.state().runs.map((r) => r.by)).toEqual([{ who: "agent", sessionId: "t1" }]);
  });
});
