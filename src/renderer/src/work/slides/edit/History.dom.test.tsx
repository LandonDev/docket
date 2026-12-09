// @vitest-environment jsdom
/**
 * A deck's History after a failed read (R3-O1): his Retry keeps the error said, its Retry spinning and focused, with no
 * bones in its place, until the answer replaces it; the list's and a kept copy's look alike.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeckHost } from "../deck";
import type { PdfEngine } from "../../pdf/engine";
import { SAMPLE_VERSIONS, VersionList, VersionLook } from "./History";

afterEach(cleanup);

describe("History's Retry", () => {
  it("the list keeps its error while his Retry's read is out", () => {
    render(<VersionList kept={{ list: null, error: "The box did not answer", retrying: true }} onRetry={() => {}} onLook={() => {}} />);
    expect(screen.getByText("The box did not answer")).toBeTruthy();
    expect(document.querySelector("[data-region]")!.hasAttribute("data-bones")).toBe(false);
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
  });

  it("a kept copy's look keeps its error, spinning, until the answer replaces it", async () => {
    let land!: () => void;
    const version = vi
      .fn<DeckHost["version"]>()
      .mockImplementationOnce(() => Promise.reject(new Error("The box did not answer")))
      .mockImplementationOnce(() => new Promise((_, refuse) => (land = () => refuse(new Error("The box is asleep")))));
    const host = { version } as unknown as DeckHost;
    const engine = { open: vi.fn(async () => ({ pages: 1 })) } as unknown as PdfEngine;
    render(<VersionLook version={SAMPLE_VERSIONS[0]!} host={host} engine={engine} restoring={false} onRestore={() => {}} onClose={() => {}} />);
    await act(async () => {});
    const retry = await screen.findByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await act(async () => {});
    expect(version).toHaveBeenCalledTimes(2);
    expect(screen.getByText("The box did not answer")).toBeTruthy();
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(document.querySelector("[data-slides-version] [data-region][data-bones]")).toBeNull();
    // The answer replaces the line: here a new cause, said in its place, the Retry still.
    await act(async () => land());
    expect(screen.queryByText("The box did not answer")).toBeNull();
    expect(screen.getByText("The box is asleep")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-slot=busy-label][data-busy]")).toBeNull();
  });
});
