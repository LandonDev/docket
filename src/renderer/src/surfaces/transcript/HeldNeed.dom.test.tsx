// @vitest-environment jsdom
/** The line over a thread's composer for its tree's waiting sends: the words, the tone, the one press, and whose items count. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostItem } from "../../work/outbox/store";

const h = vi.hoisted(() => ({
  waiting: [] as unknown[],
  parents: {} as Record<string, string>,
  metaListeners: new Set<(changes: { affected: Set<string> }) => void>(),
}));
vi.mock("../../work/outbox/store", () => ({ useOutbox: () => ({ waiting: h.waiting }) }));
vi.mock("../../work/outbox/OutboxView", () => ({
  HeldDetail: ({ item }: { item: HostItem }) => <p data-testid="detail">{item.ref.id}</p>,
  rememberOutboxTab: () => {},
}));
vi.mock("../../lib/tcserver/workspaces", () => ({ useWorkspaces: () => [] }));
vi.mock("../../lib/connection", () => ({ useEnvironments: () => [] }));
vi.mock("../../lib/tcserver/store", () => ({
  sessionStore: {
    metaOf: () => undefined,
    ancestorsOf: (id: string) => {
      const out: string[] = [];
      for (let at: string | undefined = id; at && !out.includes(at); at = h.parents[at]) out.push(at);
      return out;
    },
    onMetaChange: (listener: (changes: { affected: Set<string> }) => void) => {
      h.metaListeners.add(listener);
      return () => void h.metaListeners.delete(listener);
    },
  },
}));

import { needLinePort } from "../../lib/threads/needLinePort";
import { HeldNeed, HeldNeedSheet, useHeldRowsInView } from "./HeldNeed";

afterEach(() => {
  cleanup();
  needLinePort.adds = null;
  h.waiting = [];
  h.parents = {};
  vi.unstubAllGlobals();
});

const item = (id: string, over: Partial<HostItem> = {}): HostItem =>
  ({ ref: { at: "host", id }, kind: "mail.send", state: "held", sessionId: "chat", environmentId: "box", createdAt: 10, dismissedAt: null, summary: id, ...over }) as HostItem
const line = () => document.querySelector("[data-need]");

/** The line and its sheet as the strip holds them: the strip keeps the open key. */
function Both({ turn = false }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <>
      <HeldNeed sessionId="chat" axis="axis" turn={turn} onOpen={setOpenKey} />
      <HeldNeedSheet sessionId="chat" openKey={openKey} onClose={() => setOpenKey(null)} />
    </>
  );
}
const show = (...waiting: HostItem[]) => {
  h.waiting = waiting;
  return render(<Both />);
};

describe("HeldNeed", () => {
  it("says what the thread holds, muted with the Outbox's glyph, and one Open", () => {
    show(item("a"), item("b"), item("c", { sessionId: "other" }));
    expect(line()?.textContent).toBe("2 mails to sendOpen");
    expect(line()?.getAttribute("data-need")).toBe("held");
    expect(line()?.querySelector("[data-state]")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Open 2 mails to send");
  });

  it("leaves out a send the layout's port calls put away, and stands its Clear after the words of the slot's own row", () => {
    needLinePort.adds = {
      askQuiet: () => false,
      sendQuiet: (writerId, sendId) => writerId === "chat" && sendId === "host:a",
      Clear: ({ needs, title }) => <span data-testid="clear" data-needs={JSON.stringify(needs)}>{title}</span>,
    };
    const view = show(item("a"), item("b"));
    expect(line()?.textContent).toBe("1 mail to sendthis threadOpen");
    expect(screen.getByTestId("clear").getAttribute("data-needs")).toBe(JSON.stringify([{ sessionId: "chat", send: "host:b" }]));
    view.unmount();
    render(<Both turn />);
    expect(line()?.textContent).toBe("1 mail to send");
    expect(screen.queryByTestId("clear")).toBeNull();
    cleanup();
    show(item("a"));
    expect(line()).toBeNull();
  });

  it("draws nothing for a thread with no send that waits on him", () => {
    show(item("a", { sessionId: "other" }), item("b", { scheduledFor: 5 }), item("c", { state: "stale", dismissedAt: 3 }), item("d", { sessionId: "" }));
    expect(line()).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it("counts a send its agent wrote, at any depth, and none of another tree's", () => {
    h.parents = { kid: "chat", grandkid: "kid", stray: "elsewhere" };
    show(item("a", { sessionId: "kid" }), item("b", { sessionId: "grandkid" }), item("c", { sessionId: "stray" }));
    expect(line()?.textContent).toBe("2 mails to sendOpen");
  });

  it("counts the thread's send that waits in another computer's Outbox, as its row does", () => {
    h.parents = { kid: "chat" };
    show(item("a", { environmentId: "home" }), item("b", { sessionId: "kid", environmentId: "home" }), item("c", { sessionId: "other", environmentId: "home" }));
    expect(line()?.textContent).toBe("2 mails to sendOpen");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("detail").textContent).toBe("a");
  });

  it("counts an agent's send once the agent's own row arrives", () => {
    show(item("a", { sessionId: "kid" }));
    expect(line()).toBeNull();
    h.parents = { kid: "chat" };
    act(() => {
      for (const listener of h.metaListeners) listener({ affected: new Set(["kid", "chat"]) });
    });
    expect(line()?.textContent).toBe("1 mail to sendOpen");
  });

  it("says a failed send in red, before anything held", () => {
    show(item("a"), item("b", { state: "failed" }));
    expect(line()?.getAttribute("data-need")).toBe("failed");
    expect(line()?.querySelector('[data-state="failed"]')?.textContent).toBe("Couldn't send");
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Open the send that failed");
  });

  it("is one quiet button in a turn's row, the words its whole face", () => {
    h.waiting = [item("a"), item("b")];
    render(<Both turn />);
    expect(line()?.tagName).toBe("BUTTON");
    expect(line()?.textContent).toBe("2 mails to send");
    expect(line()?.getAttribute("aria-label")).toBe("Open 2 mails to send");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(line()!);
    expect(screen.getByTestId("detail").textContent).toBe("a");
  });

  it("opens the failed send first, else the oldest, in the head's sheet", () => {
    show(item("new", { createdAt: 30 }), item("old", { createdAt: 20 }));
    fireEvent.click(screen.getByRole("button", { name: "Open 2 mails to send" }));
    expect(screen.getByTestId("detail").textContent).toBe("old");
    expect(document.querySelector("[data-work-head-held]")).not.toBeNull();
    cleanup();
    show(item("old", { createdAt: 20 }), item("broke", { createdAt: 30, state: "failed" }));
    fireEvent.click(screen.getByRole("button", { name: "Open the send that failed" }));
    expect(screen.getByTestId("detail").textContent).toBe("broke");
  });

  it("recounts when one goes and ends with the last", () => {
    const view = show(item("a"), item("b"));
    h.waiting = [item("b")];
    view.rerender(<Both />);
    expect(line()?.textContent).toBe("1 mail to sendOpen");
    h.waiting = [];
    view.rerender(<Both />);
    expect(line()).toBeNull();
  });

  it("steps aside while the head's own held rows are on screen, and returns when they scroll away", () => {
    let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof seen) {
          seen = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    function Head({ on }: { on: boolean }) {
      return <section ref={useHeldRowsInView("chat", on)} />;
    }
    h.waiting = [item("a")];
    const view = render(
      <>
        <Head on />
        <Both />
      </>,
    );
    expect(line()).not.toBeNull();
    act(() => seen([{ isIntersecting: true }]));
    expect(line()).toBeNull();
    act(() => seen([{ isIntersecting: false }]));
    expect(line()).not.toBeNull();
    act(() => seen([{ isIntersecting: true }]));
    view.rerender(
      <>
        <Head on={false} />
        <Both />
      </>,
    );
    expect(disconnect).toHaveBeenCalled();
    expect(line()).not.toBeNull();
  });
});
