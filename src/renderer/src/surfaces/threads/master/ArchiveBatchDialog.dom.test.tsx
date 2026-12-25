// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchiveBatchDialog } from "./ArchiveBatchDialog";

afterEach(cleanup);

describe("ArchiveBatchDialog", () => {
  it("is primary and opens on its verb", async () => {
    render(<ArchiveBatchDialog which="all" count={7} onCancel={vi.fn()} onConfirm={vi.fn(async () => {})} />);
    const verb = screen.getByRole("button", { name: "Archive 7" });
    expect(verb.getAttribute("data-variant")).toBe("default");
    await waitFor(() => expect(document.activeElement).toBe(verb));
  });
});
