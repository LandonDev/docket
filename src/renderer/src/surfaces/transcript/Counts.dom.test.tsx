// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Counts } from "./Counts";

afterEach(cleanup);

describe("Counts", () => {
  it("draws nothing with nothing to say", () => {
    const { container } = render(<Counts />);
    expect(container.firstChild).toBeNull();
  });
});
