// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptySession } from "../EmptySession";
import { messageListFold } from "../../lib/messageListFold";
import { LIST_SPACE } from "../transcriptOutlineModel";
import { COLUMN_GUTTER_CLASS, ChatColumn, ChatFooter, type ChatSlots } from "./chatSlots";

afterEach(cleanup);

const slots: ChatSlots = { transcript: null, strip: <div data-testid="strip" />, composer: <div data-testid="composer" /> };
const footerOf = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-chat-footer]")!;

describe("ChatFooter", () => {
  it("follows the placement the transcript reports through its slots", () => {
    const { container, rerender } = render(<ChatColumn slots={slots} />);
    expect(footerOf(container).dataset.chatFooter).toBe("hidden");
    rerender(<ChatColumn slots={{ ...slots, placement: "beside" }} />);
    expect(footerOf(container).dataset.chatFooter).toBe("beside");
    expect(footerOf(container).style.paddingLeft).toBe(`${LIST_SPACE}px`);
    rerender(<ChatColumn slots={{ ...slots, placement: "gutter" }} />);
    expect(footerOf(container).dataset.chatFooter).toBe("gutter");
    // A placement named outright wins over the slots'.
    rerender(<ChatFooter slots={{ ...slots, placement: "beside" }} placement="hidden" />);
    expect(footerOf(container).dataset.chatFooter).toBe("hidden");
  });

  it("centres with the transcript's column while the list beside it is folded", () => {
    const { container } = render(<ChatFooter slots={slots} placement="beside" />);
    const footer = footerOf(container);
    act(() => messageListFold.set(true));
    expect(footer.style.paddingLeft).toBe("");
    expect((footer.firstElementChild as HTMLElement).className).toContain("mx-auto");
    act(() => messageListFold.set(false));
    expect(footer.style.paddingLeft).toBe(`${LIST_SPACE}px`);
    expect((footer.firstElementChild as HTMLElement).className).toContain("mr-auto");
    localStorage.clear();
    messageListFold.reload();
  });
});

describe("the empty thread and the docked footer", () => {
  it("share one class chain, so a first send moves the box and never resizes it", () => {
    const empty = render(<EmptySession composer={<div data-testid="box" />} />);
    const emptyColumn = empty.container.querySelector<HTMLElement>("[data-empty-column]")!;
    const emptyGutter = emptyColumn.parentElement!;
    const docked = render(<ChatFooter slots={{ transcript: null, strip: null, composer: <div /> }} />);
    const footer = footerOf(docked.container);
    expect(emptyColumn.className).toBe((footer.firstElementChild as HTMLElement).className);
    for (const cls of COLUMN_GUTTER_CLASS.split(" ")) {
      expect(emptyGutter.classList.contains(cls)).toBe(true);
      expect(footer.classList.contains(cls)).toBe(true);
    }
  });
});
