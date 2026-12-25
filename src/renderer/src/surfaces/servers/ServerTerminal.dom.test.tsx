import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerActor } from "@shared/contract-servers";
import { FakeServers, sampleServers } from "@shared/servers/fake";
import { registry } from "../../lib/connection/registry";
import { endWords } from "../../lib/serverStream";
import { FakeLink, FakeSocket, owner } from "../../test/fakeServerStream.testkit";
import { ServerTerminal, TerminalVerb } from "./ServerTerminal";

const agent: ServerActor = { who: "agent", sessionId: "thread_1" };
let fake: FakeServers;
let link: FakeLink;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  fake = new FakeServers({ state: sampleServers() });
  link = new FakeLink(() => fake);
  vi.spyOn(registry, "link").mockReturnValue(link as never);
  vi.stubGlobal("WebSocket", function (url: string) {
    return new FakeSocket(fake, url);
  });
});
afterEach(async () => {
  cleanup();
  // the streams linger a moment for a terminal that only moved
  await vi.advanceTimersByTimeAsync(2_000);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const settle = (ms = 100): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));
const terminal = async (by = owner): Promise<string> => {
  const a = await fake.call({ method: "servers.terminal.open", params: { serverId: "server_a", cols: 80, rows: 24 }, by });
  return "done" in a ? a.done.id : "";
};
const row = (id: string) => fake.state().terminals.find((t) => t.id === id)!;
const last = (): FakeSocket => FakeSocket.all.at(-1)!;

describe("a server's terminal", () => {
  it("opens with nothing said, says a drop only when it lasts, and goes on by itself", async () => {
    const id = await terminal();
    render(<ServerTerminal env="home" terminalId={id} label="web-1" />);
    await settle();
    expect(screen.getByRole("group", { name: "web-1" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    link.up = false;
    act(() => last().drop());
    await settle(500);
    expect(screen.queryByRole("status")).toBeNull();
    await settle(1_000);
    expect(screen.getByRole("status").textContent).toContain("Reconnecting");
    link.up = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(screen.queryByRole("status")).toBeNull();
    expect(row(id).viewers).toBe(1);
  });

  it("says how it ended with what can be done, and why one never opened", async () => {
    const id = await terminal();
    render(<ServerTerminal env="home" terminalId={id} after={<button>Open again</button>} />);
    await settle();
    await act(() => fake.call({ method: "servers.terminal.type", params: { terminalId: id, text: "exit 3\r" }, by: owner }));
    await settle();
    expect(screen.getByRole("status").textContent).toBe("The shell ended with code 3.Open again");
    cleanup();
    render(<ServerTerminal env="home" terminalId="terminal_gone" />);
    await settle();
    expect(screen.getByText("There is no such terminal here now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(endWords({ code: null, error: "dropped", words: "The connection dropped." })).toBe("The connection dropped.");
  });

  it("watches a thread's terminal until Take over, and hands it back", async () => {
    const id = await terminal(agent);
    render(
      <>
        <TerminalVerb env="home" terminalId={id} agent />
        <ServerTerminal env="home" terminalId={id} drive={false} />
      </>,
    );
    await settle();
    expect(row(id).driver).toEqual({ who: "agent", sessionId: "thread_1" });
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await settle();
    expect(row(id).driver).toMatchObject({ who: "owner" });
    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    await settle();
    expect(row(id).driver).toEqual({ who: "agent", sessionId: "thread_1" });
  });

  it("offers nothing to press on his own terminal, nor beside one this window does not show", async () => {
    const id = await terminal();
    render(<TerminalVerb env="home" terminalId={id} agent={false} />);
    render(<ServerTerminal env="home" terminalId={id} />);
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for nothing while another tab hides it, and keeps one stream through a move", async () => {
    const id = await terminal();
    const { rerender, unmount } = render(<ServerTerminal env="home" terminalId={id} />);
    await settle(300);
    rerender(<ServerTerminal env="home" terminalId={id} shown={false} />);
    await settle();
    const sent = last().sent.length;
    fake.print(id, "x".repeat(50_000));
    await settle(5_000);
    expect(last().sent.slice(sent).filter((f) => f.type !== "ping")).toEqual([]);
    unmount();
    render(<ServerTerminal env="home" terminalId={id} />);
    await settle();
    expect(FakeSocket.all).toHaveLength(1);
    cleanup();
    await settle(2_000);
    expect(row(id).viewers).toBe(0);
  });
});
