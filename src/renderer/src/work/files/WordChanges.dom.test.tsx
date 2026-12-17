// @vitest-environment jsdom
/**
 * What changed in a Word file where it lies (docs/agents/work-files.md "A Word file that changed there"): the dialog
 * asks the host for the compare and draws it; Review Each Change takes their changes in as suggestions, by the version
 * he saw, and hands the branch on; a newer change there is said and the compare drawn again; nothing to take in closes.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WordTheirs } from "@shared/contract-work-files";
import { SAMPLE_DIFF } from "../history/Compare";

const world = vi.hoisted(() => ({ asked: [] as { act: string; version?: string }[], answers: [] as unknown[], toasts: [] as string[] }));

vi.mock("./store", () => ({
  wordTheirs: async (_env: string, _workspaceId: string, _tabId: string, act: string, version?: string) => {
    world.asked.push({ act, ...(version ? { version } : {}) });
    const next = world.answers.shift();
    if (next instanceof Error) throw next;
    return next;
  },
}));
vi.mock("../../components/ui/toaster", async (original) => ({
  ...(await original<typeof import("../../components/ui/toaster")>()),
  loadToast: async () => ({ message: (title: string) => void world.toasts.push(title) }),
}));

const { default: WordChanges } = await import("./WordChanges");

// The sample's lines with one change: a paragraph they added.
const DIFF = { ...SAMPLE_DIFF, rows: [{ kind: "added" as const, id: "theirs:1" }] };
const seen = (version: string, based = true): WordTheirs => ({ diff: DIFF, based, changed: 1_800_000_000_000, version });
const draw = (answers: unknown[]) => {
  world.asked.length = 0;
  world.toasts.length = 0;
  world.answers = answers;
  const onClose = vi.fn();
  const onReview = vi.fn();
  render(<WordChanges env="box" workspaceId="w" tabId="t" name="Plan.docx" service="Teams" onClose={onClose} onReview={onReview} />);
  return { onClose, onReview };
};
const review = () => screen.getByRole("button", { name: "Review Each Change" }) as HTMLButtonElement;

afterEach(cleanup);

describe("what changed in a Word file there", () => {
  it("draws the compare, and takes their changes in as suggestions by the version he saw", async () => {
    const { onReview } = draw([seen("v2"), { suggested: 2, branchId: "br1" }]);
    expect(screen.getByRole("dialog", { name: "What changed in Teams" })).toBeTruthy();
    await waitFor(() => expect(review().disabled).toBe(false));
    // The file as he opened it is known: their changes alone, and no line says otherwise.
    expect(screen.queryByText("Your own edits since you opened it show as changes too")).toBeNull();
    await act(async () => void fireEvent.click(review()));
    await waitFor(() => expect(onReview).toHaveBeenCalledWith("br1"));
    expect(world.asked).toEqual([{ act: "see" }, { act: "suggest", version: "v2" }]);
  });

  it("says his own edits show too where the file as he opened it is not known", async () => {
    draw([seen("v2", false)]);
    expect(await screen.findByText("Your own edits since you opened it show as changes too")).toBeTruthy();
  });

  it("says a newer change there and draws the compare again, taking nothing in", async () => {
    const { onReview, onClose } = draw([seen("v2"), { moved: { changed: 1_800_000_060_000, version: "v3" } }, seen("v3")]);
    await waitFor(() => expect(review().disabled).toBe(false));
    await act(async () => void fireEvent.click(review()));
    expect(await screen.findByText(/^It changed again /)).toBeTruthy();
    await waitFor(() => expect(world.asked).toEqual([{ act: "see" }, { act: "suggest", version: "v2" }, { act: "see" }]));
    expect(onReview).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes with a word where nothing differs, and offers no review of an empty compare", async () => {
    const { onClose, onReview } = draw([seen("v2"), { suggested: 0 }]);
    await waitFor(() => expect(review().disabled).toBe(false));
    await act(async () => void fireEvent.click(review()));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(world.toasts).toEqual(["No differences"]);
    expect(onReview).not.toHaveBeenCalled();
    cleanup();
    draw([{ diff: SAMPLE_DIFF, based: true, changed: 1, version: "v2" }]);
    expect(await screen.findByText("No differences")).toBeTruthy();
    expect(review().disabled).toBe(true);
  });

  it("says a failed read and reads again on Try Again", async () => {
    draw([new Error("The computer that holds this file is out of reach."), seen("v2")]);
    expect(await screen.findByText("The computer that holds this file is out of reach.")).toBeTruthy();
    expect(review().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() => expect(review().disabled).toBe(false));
  });
});
