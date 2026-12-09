// @vitest-environment jsdom
/**
 * A receipt's picture on its way (R1-O3): one bone of the 420px slot it lands in, inside a region with the hold, never
 * a spinner in a grey box; it fails to one line with Retry in the same slot.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Picture } from "./receive";

const state: { picture: Picture } = { picture: { state: "loading" } };
vi.mock("./receive", async (original) => ({ ...(await original<object>()), usePicture: () => state.picture }));

const { ReceiptPicture } = await import("./ToConfirm");

afterEach(cleanup);

describe("a receipt's picture", () => {
  it("waits as one bone of its slot, in a region, with no spinner", () => {
    const { container } = render(<ReceiptPicture env="box" of={{ id: "r1" }} name="r1.jpg" />);
    const region = container.querySelector("[data-region][data-bones]")!;
    expect(region).not.toBeNull();
    expect(region.querySelector("[skullet-loading] .h-\\[420px\\]")).not.toBeNull();
    expect(container.querySelector("[data-slot=spinner]")).toBeNull();
  });

  it("fails to its line with Retry in the same slot", () => {
    state.picture = { state: "failed", retry: () => {} };
    const { container } = render(<ReceiptPicture env="box" of={{ id: "r1" }} name="r1.jpg" />);
    expect(container.querySelector("[data-region]")!.hasAttribute("data-bones")).toBe(false);
    expect(container.querySelector('[data-receipt-picture="failed"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    state.picture = { state: "loading" };
  });
});
