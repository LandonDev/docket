// @vitest-environment jsdom
/**
 * Round 1 of area P (R1-O4, R1-O5): a run's head sets the name on its left edge and the time on its right, tabular,
 * giving way to the message's ⋯; the conversation's toolbar stacks its fact under the name, never trailing it.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MessagesDataProvider } from "./data";
import { fixtureData, JOB } from "./fixtures";
import { MessagesScreen } from "./MessagesView";
import { patchPage, resetPages } from "./page";

vi.mock("../shell/open", () => ({ openConnections: () => {} }));

beforeAll(() => {
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  resetPages();
});

function mount(chatId: string) {
  patchPage("ws", { chatId });
  render(
    <MessagesDataProvider value={fixtureData({})}>
      <MessagesScreen workspaceId="ws" job={JOB} narrow={false} />
    </MessagesDataProvider>,
  );
}

describe("a conversation's heads", () => {
  it("puts a run's time on the head's right edge, tabular, giving way to the message's ⋯", () => {
    mount("c_dana");
    const head = document.querySelector<HTMLElement>("[data-block][data-head] [data-message-head]")!;
    expect(head.className).toContain("justify-between");
    const time = head.lastElementChild!;
    expect(time.tagName).toBe("TIME");
    expect(time.className).toContain("tabular-nums");
    expect(time.className).toContain("group-hover/message:opacity-0");
    // Round 3 of area P (R3-O2): the ⋯ shows on hover alone, so keyboard focus on a link or file keeps the time.
    expect(time.className).not.toContain("group-has-focus-visible/message:opacity-0");
    expect(time.className).not.toContain("group-focus-visible/message:opacity-0");
    expect(time.className).toContain("group-has-[[data-popup-open]]/message:opacity-0");
  });

  it("stacks the chat's fact under its name in the toolbar, on the name's edge", () => {
    mount("c_dana");
    const head = document.querySelector<HTMLElement>("[data-chat-head]")!;
    expect(head.className).toContain("flex-col");
    expect(head.className).not.toContain("items-baseline");
    const fact = head.lastElementChild!;
    expect(fact.className).toContain("text-xs");
    expect(fact.className).toContain("leading-4");
  });
});
