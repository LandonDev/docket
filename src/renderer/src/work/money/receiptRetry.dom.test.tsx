// @vitest-environment jsdom
/**
 * His Retry on a receipt picture that did not load (R3-O1): the failed slot stays, its Retry spinning and focused,
 * with no wait in its place, until the answer replaces it.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const asks: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
vi.mock("./api", async (original) => ({
  ...(await original<object>()),
  request: () => new Promise((resolve, reject) => asks.push({ resolve, reject })),
}));
if (!URL.createObjectURL) URL.createObjectURL = () => "blob:x";
if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};

const { ReceiptPicture } = await import("./ToConfirm");

afterEach(() => {
  cleanup();
  asks.length = 0;
});

describe("a receipt picture's Retry", () => {
  it("keeps the failed line, spinning, until the picture comes", async () => {
    const { container } = render(<ReceiptPicture env="box" of={{ id: "r1" }} name="r1.jpg" />);
    await act(async () => asks.shift()!.reject(new Error("did not answer")));
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await act(async () => {});
    expect(asks).toHaveLength(1);
    expect(container.querySelector('[data-receipt-picture="failed"]')).not.toBeNull();
    expect(container.querySelector("[data-bones]")).toBeNull();
    expect(retry.isConnected).toBe(true);
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    await act(async () => asks.shift()!.resolve({ parts: 1, mime: "image/png", name: "r1.png", size: 3, dataBase64: "AAAA" }));
    expect(container.querySelector('[data-receipt-picture="failed"]')).toBeNull();
    expect(container.querySelector("img")).not.toBeNull();
  });
});
