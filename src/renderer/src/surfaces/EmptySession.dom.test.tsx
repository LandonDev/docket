// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptySession } from "./EmptySession";

afterEach(cleanup);

describe("EmptySession", () => {
  it("renders an empty column when the composer docks under the pane", () => {
    const { container } = render(<EmptySession />);
    const root = container.querySelector("[data-empty-session]");
    expect(root).not.toBeNull();
    expect(root!.childElementCount).toBe(0);
  });
});
