// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchiveBatchDialog } from "./ArchiveBatchDialog";

afterEach(cleanup);

describe("ArchiveBatchDialog", () => {
  it("offers no checkbox and its verb is never destructive: a batch archive never deletes anything (I R15-S2)", () => {
    render(<ArchiveBatchDialog which="done" count={3} onCancel={vi.fn()} onConfirm={vi.fn(async () => {})} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Archive 3" }).getAttribute("data-variant")).toBe("default");
  });

  it("is primary and opens on its verb", async () => {
    render(<ArchiveBatchDialog which="all" count={7} onCancel={vi.fn()} onConfirm={vi.fn(async () => {})} />);
    const verb = screen.getByRole("button", { name: "Archive 7" });
    expect(verb.getAttribute("data-variant")).toBe("default");
    await waitFor(() => expect(document.activeElement).toBe(verb));
  });
});
