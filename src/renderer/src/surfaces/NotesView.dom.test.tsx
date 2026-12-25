// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The notes surface on the design system: the filter is an InputGroup, a
 * note's row is an ItemButton on the type grid, the note's Preview and Source are line tabs,
 * the source field is the Textarea and Delete asks first.
 */

const h = vi.hoisted(() => ({
  pending: null as Promise<unknown> | null,
  workspaces: [] as { id: string; environmentId: string; name: string; path: string; git: boolean; createdAt: number }[],
  notes: [
    { id: "n1", slug: "gate-notes", title: "Gate notes", body: "The gate holds a merge.", createdAt: 1, updatedAt: 2 },
    { id: "n2", slug: "deploy", title: "Deploy", body: "Ship on green.", createdAt: 1, updatedAt: 1 },
  ],
}));

vi.mock("../lib/notes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/notes")>()),
  readNotes: () => h.pending ?? Promise.resolve(h.notes),
  upsertNote: vi.fn((_env: string, note: { id: string }) => Promise.resolve({ ...h.notes[0], ...note })),
  deleteNote: vi.fn(() => Promise.resolve()),
  createNote: vi.fn((_env: string, note: object) => Promise.resolve({ id: "n3", slug: "untitled", createdAt: 3, updatedAt: 3, ...note })),
}));
vi.mock("../lib/connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/connection")>()),
  registry: { primary: () => ({ environmentId: "local" }), environment: () => ({ name: "The box" }) },
}));
vi.mock("../hooks/useTabGroupLogos", () => ({ useTabGroupLogos: () => ({}) }));
vi.mock("../lib/tcserver/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/tcserver/workspaces")>()),
  useWorkspaces: () => h.workspaces,
}));
vi.mock("./AgentMarkdown", () => ({
  AgentMarkdown: ({ text }: { text: string }) => <div data-markdown>{text}</div>,
  MarkdownSourceHighlight: ({ text }: { text: string }) => <span>{text}</span>,
}));
vi.mock("../chrome/TitleBar", () => ({ OverlayNav: () => null }));
vi.mock("../chrome/WindowControls", () => ({ WindowControls: () => null }));

import { NotesView } from "./NotesView";
import { createNote, deleteNote, upsertNote } from "../lib/notes";

afterEach(cleanup);

const onClose = vi.fn();

async function mount() {
  onClose.mockClear();
  const view = render(<NotesView besideRail onClose={onClose} />);
  await act(async () => {});
  return view;
}

describe("the notes view", () => {
  it("deletes inside the confirm, which plays its exit before the list moves on; a refusal is its red line", async () => {
    const view = await mount();
    fireEvent.click(view.getByRole("button", { name: /Deploy/ }));
    vi.mocked(deleteNote).mockRejectedValueOnce(new Error("The host did not answer"));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Delete…" }));
    });
    const dialog = view.getByRole("alertdialog");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    });
    expect(within(view.getByRole("alertdialog")).getByText("The host did not answer")).toBeTruthy();
    expect((view.getByLabelText("Note title") as HTMLInputElement).value).toBe("Deploy");
    const closed: boolean[] = [];
    const watch = new MutationObserver(() => closed.push(dialog.hasAttribute("data-closed")));
    watch.observe(dialog, { attributes: true });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    });
    await waitFor(() => expect(view.queryByRole("alertdialog")).toBeNull());
    watch.disconnect();
    // The dialog closed itself while its note was still on screen.
    expect(closed).toContain(true);
    expect(deleteNote).toHaveBeenLastCalledWith("local", "n2");
  });

  it("leaves Escape inside the Delete confirm to the confirm, and closes from the page", async () => {
    const view = await mount();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Delete…" }));
    });
    const cancel = view.getByRole("button", { name: "Cancel" });
    expect(cancel.closest('[role="alertdialog"]')).not.toBeNull();
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets a focused field go on Escape and keeps its text", async () => {
    const view = await mount();
    const title = view.getByLabelText("Note title") as HTMLInputElement;
    title.focus();
    fireEvent.keyDown(title, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(title);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("draws the list's skeleton alone while the notes load: the detail says nothing", async () => {
    h.pending = new Promise(() => {});
    try {
      const view = await mount();
      expect(view.getAllByRole("status")).toHaveLength(1);
      expect(view.queryByText("Select a note")).toBeNull();
    } finally {
      h.pending = null;
    }
  });

  it("with no notes says so once and offers New note", async () => {
    const saved = h.notes;
    h.notes = [];
    try {
      const view = await mount();
      expect(view.getAllByText("No notes yet")).toHaveLength(1);
      expect(view.queryByText("Select a note")).toBeNull();
      const action = view.getAllByRole("button", { name: "New note" }).find((el) => el.closest('[data-slot="empty"]'));
      expect(action).toBeTruthy();
      await act(async () => {
        fireEvent.click(action!);
      });
      expect(createNote).toHaveBeenCalled();
    } finally {
      h.notes = saved;
    }
  });

  // Council round 4 (O F7.1): Inbox's words, one way for both pages (DESIGN "Loading and empty states").
  it("a filter that matches nothing says so in the Inbox's words and Clear filters lists the notes again", async () => {
    const view = await mount();
    const filter = view.getByLabelText("Filter notes") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(view.getByText("Nothing matches")).toBeTruthy();
    expect(view.getByText("Filters are narrowing this list")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
    expect(filter.value).toBe("");
    expect(view.getByRole("button", { name: /Deploy/ })).toBeTruthy();
  });

  it("opens only a listed note: a filter that hides it blanks the detail, and clearing the filter brings it back", async () => {
    const view = await mount();
    fireEvent.click(view.getByRole("button", { name: /Deploy/ }));
    const filter = view.getByLabelText("Filter notes") as HTMLInputElement;
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(view.getByText("Nothing matches")).toBeTruthy();
    expect(view.queryByLabelText("Note title")).toBeNull();
    expect(view.queryByRole("button", { name: "Delete…" })).toBeNull();
    fireEvent.change(filter, { target: { value: "gate" } });
    expect(view.queryByLabelText("Note title")).toBeNull();
    fireEvent.change(filter, { target: { value: "" } });
    expect((view.getByLabelText("Note title") as HTMLInputElement).value).toBe("Deploy");
  });

  it("keeps the open note listed while its own edit stops it matching the filter", async () => {
    const view = await mount();
    fireEvent.click(view.getByRole("button", { name: /Deploy/ }));
    fireEvent.change(view.getByLabelText("Filter notes"), { target: { value: "green" } });
    await act(async () => {
      fireEvent.click(view.getByRole("tab", { name: "Source" }));
    });
    fireEvent.change(view.getByLabelText("Note source"), { target: { value: "Ship on red." } });
    await waitFor(() => expect(vi.mocked(upsertNote)).toHaveBeenCalledWith("local", expect.objectContaining({ id: "n2", body: "Ship on red." })), { timeout: 2000 });
    await act(async () => {});
    expect(view.getByRole("button", { name: /Deploy/ })).toBeTruthy();
    expect((view.getByLabelText("Note source") as HTMLTextAreaElement).value).toBe("Ship on red.");
  });

  it("moves through the list with the arrows from the field, and the list is one tab stop", async () => {
    Element.prototype.scrollIntoView = () => {};
    const view = await mount();
    const rows = () => view.getAllByRole("button").filter((el) => el.hasAttribute("data-roving-key"));
    fireEvent.click(rows()[0]!);
    expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1);
    const filter = view.getByLabelText("Filter notes");
    filter.focus();
    await act(async () => {
      fireEvent.keyDown(filter, { key: "ArrowDown" });
    });
    expect(rows()[1]!.getAttribute("aria-current")).toBe("true");
    expect(rows()[1]!.tabIndex).toBe(0);
    expect(rows()[0]!.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(filter);
    // On a row, the arrows move focus with the selection; the ends hold.
    rows()[1]!.focus();
    await act(async () => {
      fireEvent.keyDown(rows()[1]!, { key: "ArrowDown" });
    });
    expect(rows()[1]!.getAttribute("aria-current")).toBe("true");
    await act(async () => {
      fireEvent.keyDown(rows()[1]!, { key: "ArrowUp" });
    });
    expect(rows()[0]!.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("says a failed New note over the listed notes as one red line under the list's head", async () => {
    const view = await mount();
    vi.mocked(createNote).mockRejectedValueOnce(new Error("SQLITE_FULL: database or disk is full"));
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "New note" }));
    });
    const line = view.getByRole("alert");
    expect(line.textContent).toBe("Couldn't make a note");
    expect(line.className).toContain("text-destructive");
    expect(view.container.textContent).not.toContain("SQLITE_FULL");
    // The notes stay listed under it.
    expect(view.getByRole("button", { name: /Deploy/ })).toBeTruthy();
  });

  // council 5 S F7.1: a later read that fails keeps the rows on screen and offers Retry on its red line.
  it("over listed notes, a failed read keeps them and says so in one red line with Retry", async () => {
    const view = await mount();
    vi.mocked(createNote).mockResolvedValueOnce({ id: "n3", slug: "untitled", title: "Untitled", body: "", createdAt: 3, updatedAt: 3 });
    const failed = Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:8787"));
    failed.catch(() => {});
    h.pending = failed;
    try {
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "New note" }));
      });
      expect(view.getByRole("alert").textContent).toBe("Couldn't load notes on the box");
      expect(view.container.textContent).not.toContain("ECONNREFUSED");
      expect(view.queryByText("No notes yet")).toBeNull();
      expect(view.getByRole("button", { name: /Deploy/ })).toBeTruthy();
      h.pending = null;
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "Retry" }));
      });
      expect(view.queryByRole("alert")).toBeNull();
    } finally {
      h.pending = null;
    }
  });

  it("with no note to show, a failed load is one red line under the head with Retry, never an empty state (R1-O4)", async () => {
    const failed = Promise.reject(new Error("connect ECONNREFUSED 127.0.0.1:8787"));
    failed.catch(() => {});
    h.pending = failed;
    try {
      const view = await mount();
      expect(view.container.querySelector('[data-slot="empty"]')).toBeNull();
      const line = view.getByRole("alert");
      expect(line.textContent).toBe("Couldn't load notes on the box");
      expect(line.className).toContain("text-destructive");
      expect(view.queryByText("No notes yet")).toBeNull();
      expect(view.container.textContent).not.toContain("ECONNREFUSED");
      h.pending = null;
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "Retry" }));
      });
      expect(view.queryByText("Couldn't load notes on the box")).toBeNull();
      expect(view.getByRole("button", { name: /Deploy/ })).toBeTruthy();
    } finally {
      h.pending = null;
    }
  });

  // Council round 4 (O F7.2): a note with no workspace drew its time alone on a line above its title.
  it("sets a note's time on its workspace's line, and on its title's line when it has no workspace", async () => {
    const saved = h.notes;
    h.notes = [{ ...saved[1], sourceCwd: "/Users/me/IdeaProjects/practice-gateway" } as (typeof saved)[number], saved[0]];
    h.workspaces = [{ id: "w1", environmentId: "local", name: "Proof gateway", path: "/Users/me/IdeaProjects/practice-gateway", git: true, createdAt: 1 }];
    try {
      const view = await mount();
      const withPlace = view.getByRole("button", { name: /Deploy/ });
      const bare = view.getByRole("button", { name: /Gate notes/ });
      // With a workspace: two lines, the time beside the workspace's name, none beside the title.
      expect(withPlace.querySelector("[data-row-title]")!.parentElement!.querySelector("[data-row-time]")).toBeNull();
      expect(withPlace.textContent).toContain("Proof gateway");
      // With none: the title's line holds the time, and nothing stands above the title.
      const titleLine = bare.querySelector("[data-row-title]")!.parentElement!;
      expect(titleLine.querySelector("[data-row-time]")).not.toBeNull();
      expect(bare.firstElementChild).toBe(titleLine);
    } finally {
      h.notes = saved;
      h.workspaces = [];
    }
  });

  // Council round 4 (S F7.1): a failed save printed the host's rejection as it came.
  it("says a failed save in plain words, the host's own text on hover alone", async () => {
    vi.mocked(upsertNote).mockRejectedValueOnce(new Error("notes.upsert: EACCES: permission denied, open '/srv/notes/deploy.md'"));
    const view = await mount();
    fireEvent.click(view.getByRole("button", { name: /Deploy/ }));
    fireEvent.change(view.getByLabelText("Note title"), { target: { value: "Deploy now" } });
    const line = await waitFor(() => view.getByText("Couldn't save this note"), { timeout: 2000 });
    expect(line.getAttribute("data-slot")).toBe("fail-line");
    expect(view.container.textContent).not.toContain("EACCES");
  });

});
