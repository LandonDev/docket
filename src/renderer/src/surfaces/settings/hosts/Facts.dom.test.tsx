// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Facts } from "./Facts";

afterEach(cleanup);

describe("Facts", () => {

  it("leaves out an absent fact and takes a fact of its own tone", () => {
    const { container } = render(<Facts parts={[null, "Opus", false, <b key="w">Not approved</b>]} />);
    expect([...container.querySelectorAll("[data-slot=facts] > span")].map((s) => s.textContent)).toEqual(["Opus", "Not approved"]);
  });

  it("draws nothing for no facts", () => {
    const { container } = render(<Facts parts={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
