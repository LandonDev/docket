// @vitest-environment jsdom
/** The line over a Work thread's composer for its waiting sends: the words, the tone, and the one press. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostItem } from "../../work/outbox/store";

const outbox = vi.hoisted(() => ({ waiting: [] as unknown[] }));
vi.mock("../../work/outbox/store", () => ({ useOutbox: () => ({ waiting: outbox.waiting }) }));
vi.mock("../../work/outbox/OutboxView", () => ({
  HeldDetail: ({ item }: { item: HostItem }) => <p data-testid="detail">{item.ref.id}</p>,
  rememberOutboxTab: () => {},
}));
vi.mock("../../lib/tcserver/workspaces", () => ({ useWorkspaces: () => [] }));
vi.mock("../../lib/connection", () => ({ useEnvironments: () => [] }));

import { HeldNeed } from "./HeldNeed";

afterEach(cleanup);

const item = (id: string, over: Partial<HostItem> = {}): HostItem =>
  ({ ref: { at: "host", id }, kind: "mail.send", state: "held", sessionId: "chat", environmentId: "box", createdAt: 10, dismissedAt: null, summary: id, ...over }) as HostItem
const line = () => document.querySelector("[data-held-need]");
const show = (...waiting: HostItem[]) => {
  outbox.waiting = waiting;
  return render(<HeldNeed sessionId="chat" axis="axis" />);
};

describe("HeldNeed", () => {
  it("says what the thread holds, muted with the Outbox's glyph, and one Open", () => {
    show(item("a"), item("b"), item("c", { sessionId: "other" }));
    expect(line()?.textContent).toBe("2 mails to sendOpen");
    expect(line()?.querySelector("[data-state]")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Open 2 mails to send");
  });

  it("draws nothing for a thread with no send that waits on him", () => {
    show(item("a", { sessionId: "other" }), item("b", { scheduledFor: 5 }), item("c", { state: "stale", dismissedAt: 3 }));
    expect(line()).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it("says a failed send in red, before anything held", () => {
    show(item("a"), item("b", { state: "failed" }));
    expect(line()?.querySelector('[data-state="failed"]')?.textContent).toBe("Couldn't send");
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Open the send that failed");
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
    outbox.waiting = [item("b")];
    view.rerender(<HeldNeed sessionId="chat" axis="axis" />);
    expect(line()?.textContent).toBe("1 mail to sendOpen");
    outbox.waiting = [];
    view.rerender(<HeldNeed sessionId="chat" axis="axis" />);
    expect(line()).toBeNull();
  });
});
