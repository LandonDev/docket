// @vitest-environment jsdom
/**
 * A message's menu: a right-click on his bubble or a thread's reply offers Copy message, Send to thread… and Report
 * to Docket…; the Send icon beside Copy, and on a closing line, opens the last two. Each opens the one picker with
 * the message as its source.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ asks: [] as unknown[], copied: [] as string[] }));
vi.mock("../../lib/sendToThreadPort", () => ({ openSendToThread: (ask: unknown) => void h.asks.push(ask) }));
vi.mock("../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../lib/clipboard", () => ({ COPIED_MS: 1200, copyText: async (text: string) => void h.copied.push(text) }));

import { warmMenus } from "../../chrome/menuRows";
import type { Block } from "../../lib/session";
import { menuChunk } from "../chunks";
import { TranscriptSessionContext } from "../transcriptSession";
import { MessageMenu, SendMessageButton } from "./MessageMenu";
import { TranscriptBlock } from "./TranscriptBlock";
import { TurnEnd } from "./TurnEnd";

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});
beforeEach(() => {
  h.asks.length = 0;
  h.copied.length = 0;
});
afterEach(cleanup);

const SOURCE = { sessionId: "s1", seq: 9, text: "The reply.", wrote: "thread" as const };
const rows = () => screen.getAllByRole("menuitem").map((el) => el.textContent);
const rightClick = async (el: Element) => act(async () => void fireEvent.contextMenu(el, { clientX: 20, clientY: 20 }));

describe("a message's menu", () => {
  it("a right-click offers Copy message, then the two ways it leaves its thread", async () => {
    const onCopy = vi.fn();
    render(
      <MessageMenu source={() => SOURCE} onCopy={onCopy}>
        <div data-testid="message">The reply.</div>
      </MessageMenu>,
    );
    await rightClick(screen.getByTestId("message"));
    expect(rows()).toEqual(["Copy message", "Send to thread…", "Report to Docket…"]);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Report to Docket…" })));
    expect(h.asks).toEqual([{ kind: "report", source: SOURCE }]);
    await rightClick(screen.getByTestId("message"));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" })));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it("with no copy to give yet (a forward not read back), there is no menu", async () => {
    render(
      <MessageMenu source={() => SOURCE}>
        <div data-testid="message">words</div>
      </MessageMenu>,
    );
    await rightClick(screen.getByTestId("message"));
    expect(screen.queryAllByRole("menuitem")).toEqual([]);
  });

  it("with no thread around it, only copies", async () => {
    render(
      <MessageMenu source={() => null} onCopy={() => {}}>
        <div data-testid="message">words</div>
      </MessageMenu>,
    );
    await rightClick(screen.getByTestId("message"));
    expect(rows()).toEqual(["Copy message"]);
  });

  it("the Send icon opens the same two rows, the source read at the press", async () => {
    let seq = 1;
    render(<SendMessageButton source={() => ({ ...SOURCE, seq })} />);
    seq = 9;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send to another thread" })));
    expect(rows()).toEqual(["Send to thread…", "Report to Docket…"]);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Send to thread…" })));
    expect(h.asks).toEqual([{ kind: "send", source: SOURCE }]);
  });
});

describe("where the menu stands", () => {
  const reply: Block = { id: "a", role: "assistant", text: "Fixed in @thread:abc now.", seq: 12 };

  it("a thread's reply sends by its row and copies its words; one still landing only copies", async () => {
    const view = render(
      <TranscriptSessionContext.Provider value="s1">
        <TranscriptBlock block={reply} stickyIndex={0} />
      </TranscriptSessionContext.Provider>,
    );
    await rightClick(view.container.querySelector("[data-block=a]")!);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Send to thread…" })));
    expect(h.asks).toEqual([{ kind: "send", source: { sessionId: "s1", seq: 12, text: reply.text, wrote: "thread" } }]);
    await rightClick(view.container.querySelector("[data-block=a]")!);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy message" })));
    expect(h.copied).toEqual(["Fixed in @thread:abc now."]);
    view.unmount();
    const landing = render(
      <TranscriptSessionContext.Provider value="s1">
        <TranscriptBlock block={{ ...reply, streaming: true }} stickyIndex={0} />
      </TranscriptSessionContext.Provider>,
    );
    await rightClick(landing.container.querySelector("[data-block=a]")!);
    expect(rows()).toEqual(["Copy message"]);
  });

  it("a closing line's Send carries the whole reply as Copy takes it, its last message's row the reference", async () => {
    const blocks: Block[] = [
      { id: "u", role: "user", text: "go", seq: 1, durationMs: 4000 },
      { id: "a1", role: "assistant", text: "First I looked.", seq: 3 },
      { id: "t", role: "tool", text: "", tool: { name: "Bash", status: "completed" } },
      { id: "a2", role: "assistant", text: "Then I found it.", seq: 7 },
    ];
    const turn = { id: "u", blocks, settled: true, durationMs: 4000, isLast: true } as never;
    render(
      <TranscriptSessionContext.Provider value="s1">
        <TurnEnd turn={turn} harnessOf={() => undefined} turnState={null} />
      </TranscriptSessionContext.Provider>,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send to another thread" })));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Report to Docket…" })));
    expect(h.asks).toEqual([{ kind: "report", source: { sessionId: "s1", seq: 7, text: "First I looked.\n\nThen I found it.", wrote: "thread", whole: true } }]);
  });
});
