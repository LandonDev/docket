import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HarnessIcon } from "./HarnessIcon";

afterEach(cleanup);

describe("HarnessIcon", () => {
  it("draws the Muse mark inline in currentColor, so it follows the text in both themes", () => {
    const { container } = render(<HarnessIcon harness="muse" className="size-3.5" />);
    expect(container.querySelector("img")).toBeNull();
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("class")).toContain("size-3.5");
  });

});
