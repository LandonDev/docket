// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HTML_RENDER_MAX_HEIGHT, htmlRenderFrameHeight, HTML_RENDER_COLUMN_WIDTH } from "@shared/htmlRender";

vi.mock("../../lib/copyMessage", () => ({ copyUserMessage: vi.fn(() => Promise.resolve()) }));
vi.mock("../../lib/sounds", () => ({ playCue: vi.fn() }));

import { HtmlPagePlaceholder } from "./TranscriptBlock";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("HtmlPagePlaceholder", () => {
  const reference = {
    sessionId: "sess",
    pageId: "page1234567890ab",
    title: "Chart",
    height: HTML_RENDER_MAX_HEIGHT,
    heights: [
      [320, 500],
      [864, 410],
    ] as const,
  };

  it("holds the frame's reserved height, full width, one rounded-lg block with no padding", () => {
    const { container } = render(<HtmlPagePlaceholder reference={reference} />);
    const box = container.querySelector<HTMLElement>("[data-page-placeholder]")!;
    expect(box.getAttribute("role")).toBe("status");
    expect(box.style.height).toBe(`${htmlRenderFrameHeight(reference, HTML_RENDER_COLUMN_WIDTH)}px`);
    expect(classes(box)).toEqual(expect.arrayContaining(["my-1", "w-full"]));
    expect(box.className).not.toMatch(/\bp-\d/);
    const block = box.querySelector("[data-bone]")!;
    expect(classes(block)).toEqual(expect.arrayContaining(["size-full", "rounded-lg"]));
    expect(classes(block)).not.toContain("rounded-xl");
  });
});
