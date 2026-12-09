// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { pushListeners, request } = vi.hoisted(() => ({
  pushListeners: [] as ((push: unknown) => void)[],
  request: vi.fn((method: string, params: { sessionId: string; text?: string }) => {
    if (method === "session.notes.get") {
      return Promise.resolve({ text: "## Goal\n\nShip the notes panel.\n\n## State\n\n- panel in flight\n", updatedAt: Date.now() - 120_000, path: "/p/notes.md" });
    }
    if (method === "session.notes.set") return Promise.resolve({ text: params.text, updatedAt: Date.now(), path: "/p/notes.md" });
    return Promise.resolve(null);
  }),
}));

vi.mock("../../lib/linkMayCore", () => ({ useLinkMay: () => true }));
vi.mock("../../lib/connection", () => {
  const link = {
    environmentId: "local",
    request,
    onOpen: () => () => {},
    onPush: (l: (push: unknown) => void) => {
      pushListeners.push(l);
      return () => {};
    },
  };
  return {
    registry: {
      linkOf: () => link,
      onLink: (listener: (link: unknown, event: string) => void) => {
        listener(link, "added");
        return () => {};
      },
    },
  };
});
// The markdown renderer pulls the code-block stack; the panel's contract is what it hands over.
vi.mock("../AgentMarkdown", () => ({
  AgentMarkdown: ({ text, size }: { text: string; size?: string }) => (
    <div data-testid="md" data-size={size}>
      {text}
    </div>
  ),
  MarkdownSourceHighlight: ({ text }: { text: string }) => <span>{text}</span>,
}));

// Base UI's scroll area asks for running animations; jsdom has none.
if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

import { resetNotesStore } from "../../lib/threadNotes";
import type { Session } from "../../lib/session";
import { NotesBody, NotesView, notesSaveWhy } from "./NotesPanel";
import { resetTooltips, tooltipChunk, warmTooltips } from "../../components/ui/tooltip";

const session = { id: "s1", environmentId: "local", title: "Notes feature", cwd: "/p", status: "idle", blocks: [] } as unknown as Session;
const push = (p: unknown): void => {
  for (const l of pushListeners) l(p);
};
const flush = (): Promise<void> => act(() => new Promise((r) => setTimeout(r, 0)));

beforeEach(() => {
  resetNotesStore();
  request.mockClear();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("NotesBody", () => {
  it("renders the notes live", async () => {
    render(<NotesBody session={session} />);
    await flush();
    expect(screen.getByTestId("md").textContent).toContain("Ship the notes panel.");
    expect(screen.getByText("Updated 2m ago")).toBeTruthy();
    // The section's top row: 36px on the panel's 12px inset, as Changes, Build, Notes and Files all draw it.
    const top = screen.getByText("Updated 2m ago").closest('[data-slot="section-top"]')!;
    // 36px: a 16px line 10px from each edge, so a failed save's reason can stack under it (R3-O1).
    expect(top.className.split(/\s+/)).toContain("py-2.5");
    expect(top.firstElementChild!.className.split(/\s+/)).toContain("h-4");
    expect(top.className).toContain("px-3");

    expect(screen.getByTestId("md").dataset.size).toBe("compact");
    act(() => push({ push: "notes", sessionId: "s1", doc: { text: "## Goal\n\nShipped.\n", updatedAt: Date.now(), path: "/p/notes.md" } }));
    expect(screen.getByTestId("md").textContent).toContain("Shipped.");
  });

  it("the person's edit saves on Done as the whole text", async () => {
    render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    expect(field.value).toContain("## State\n\n- panel in flight");
    fireEvent.change(field, { target: { value: "## Goal\n\nShip.\n\n## State\n\n- panel done\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await flush();
    expect(request).toHaveBeenCalledWith("session.notes.set", { sessionId: "s1", text: "## Goal\n\nShip.\n\n## State\n\n- panel done\n" });
    expect(screen.getByTestId("md").textContent).toContain("panel done");
  });

  it("a push while editing is offered, never forced into the draft", async () => {
    render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "## Goal\n\nmine\n" } });
    act(() => push({ push: "notes", sessionId: "s1", doc: { text: "## Goal\n\ntheirs\n", updatedAt: Date.now(), path: "/p/notes.md" } }));
    expect(field.value).toBe("## Goal\n\nmine\n");
    expect(screen.getByText("The thread updated the notes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load theirs" }));
    expect(field.value).toBe("## Goal\n\ntheirs\n");
  });

  it("a draft still waiting on its debounce lands when the body leaves", async () => {
    const { unmount } = render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "## Goal\n\nTyped, then switched sections\n" } });
    unmount();
    await flush();
    expect(request).toHaveBeenCalledWith("session.notes.set", { sessionId: "s1", text: "## Goal\n\nTyped, then switched sections\n" });
  });

  it("Copy as brief puts the first message of a successor on the clipboard", async () => {
    render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Copy as brief" }));
    await flush();
    const written = (navigator.clipboard.writeText as unknown as { mock: { calls: string[][] } }).mock.calls[0][0];
    expect(written.startsWith('Continue the work of thread "Notes feature".')).toBe(true);
    expect(written).toContain("**State**\n\n- panel in flight");
  });

  it("Escape in the editor is Done", async () => {
    render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "## Goal\n\nEscaped.\n" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await flush();
    expect(screen.queryByLabelText("Notes source")).toBeNull();
    expect(request).toHaveBeenCalledWith("session.notes.set", { sessionId: "s1", text: "## Goal\n\nEscaped.\n" });
  });

  it("a failed save says so in red with its reason, and keeps his draft in sight", async () => {
    render(<NotesBody session={session} />);
    await flush();
    request.mockImplementationOnce(() => Promise.reject(new Error("not connected")));
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByLabelText("Notes source"), { target: { value: "## Goal\n\nlost?\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await flush();
    const mark = screen.getByText("Save failed").closest<HTMLElement>('[data-slot="status-mark"]')!;
    expect(mark.dataset.state).toBe("failed");
    // R3-O1: a link that is down is the composer's line to say: no reason here, and no detail on the mark.
    expect(mark.querySelector('[data-slot="status-detail"]')).toBeNull();
    expect(document.querySelector("[data-save-why]")).toBeNull();
    // The source stays open with his words, never the old rendered text (rightpanel-16).
    expect((screen.getByLabelText("Notes source") as HTMLTextAreaElement).value).toBe("## Goal\n\nlost?\n");
    expect(screen.queryByTestId("md")).toBeNull();
  });

  it("a reason the line keeps stacks under the word on its edge and wraps, never cut (R3-O1)", async () => {
    render(<NotesBody session={session} />);
    await flush();
    request.mockImplementationOnce(() => Promise.reject(new Error("no answer in 15s")));
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    fireEvent.change(screen.getByLabelText("Notes source"), { target: { value: "## Goal\n\nx\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await flush();
    const mark = screen.getByText("Save failed").closest<HTMLElement>('[data-slot="status-mark"]')!;
    // The word stands alone on its line; the reason is its own line under it.
    expect(mark.querySelector('[data-slot="status-detail"]')).toBeNull();
    const why = document.querySelector<HTMLElement>("[data-save-why]")!;
    expect(why.textContent).toBe("Its host did not answer");
    const cls = why.className.split(/\s+/);
    // 2px under, on the word's edge (the 14px glyph and 8px gap), wrapping rather than cut.
    expect(cls).toEqual(expect.arrayContaining(["mt-0.5", "ps-5.5", "text-pretty"]));
    expect(cls).not.toContain("truncate");
    expect(why.closest('[data-slot="tooltip-trigger"]')).toBeNull();
    // It runs across the whole top row, under the actions too, so it wraps at the panel's edge, not at Retry's.
    expect(why.parentElement!.getAttribute("data-slot")).toBe("section-top");
  });

  it("says why a save failed as the link does, the host named (R1-O12)", () => {
    expect(notesSaveWhy(new Error("not connected"), "The box")).toBeNull();
    expect(notesSaveWhy(new Error("connection closed"), "The box")).toBeNull();
    expect(notesSaveWhy(new Error("no answer in 15s"), "The box")).toBe("The box did not answer");
    expect(notesSaveWhy(new Error("forbidden: session.notes.set needs admin"), "The box")).toBe("This computer's key may not do that on the box");
    expect(notesSaveWhy(new Error("did not answer"), "MacBook")).toBe("MacBook did not answer");
    expect(notesSaveWhy(new Error("ENOSPC"))).toBeNull();
  });

  it("Retry saves the kept draft again; the line stays, spinning, until the answer", async () => {
    request.mockImplementationOnce(() => Promise.resolve({ text: "", updatedAt: null, path: null }));
    render(<NotesBody session={session} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Start the notes" }));
    fireEvent.change(screen.getByLabelText("Notes source"), { target: { value: "## Goal\n\nfirst\n" } });
    request.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await flush();
    expect(screen.queryByText("No notes yet")).toBeNull();
    expect(screen.getByText("Save failed")).toBeTruthy();
    expect((screen.getByLabelText("Notes source") as HTMLTextAreaElement).value).toBe("## Goal\n\nfirst\n");
    let answer: (v: unknown) => void = () => {};
    request.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(request).toHaveBeenLastCalledWith("session.notes.set", { sessionId: "s1", text: "## Goal\n\nfirst\n" });
    expect(screen.getByText("Save failed")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => answer({ text: "## Goal\n\nfirst\n", updatedAt: Date.now(), path: "/p/notes.md" }));
    expect(screen.queryByText("Save failed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  // rightpanel-03: a key that may not write the notes reads them, with no Edit and no "Start the notes".
  it("offers a read key no Edit", () => {
    const view = (text: string) =>
      render(<NotesView loading={false} text={text} updatedAt={null} saving="idle" why={null} editing={false} draft="" remoteChanged={false} title="T" onDone={() => {}} onChange={() => {}} onLoadTheirs={() => {}} />);
    view("# Plan\n\nShip it");
    expect(screen.queryByRole("button", { name: "Edit notes" })).toBeNull();
    cleanup();
    view("");
    expect(screen.getByText("No notes yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start the notes" })).toBeNull();
  });

  // Round 2: an edit begun while the host is away could only fail to save; Edit and Start the notes wait.
  it("holds Edit and Start the notes while the host is away", () => {
    const view = (text: string) =>
      render(<NotesView loading={false} text={text} updatedAt={null} saving="idle" why={null} editing={false} draft="" remoteChanged={false} title="T" onEdit={() => {}} held="The box is offline" onDone={() => {}} onChange={() => {}} onLoadTheirs={() => {}} />);
    view("# Plan\n\nShip it");
    const edit = screen.getByRole("button", { name: "Edit notes" }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.closest("[data-held]")).not.toBeNull();
    cleanup();
    view("");
    expect((screen.getByRole("button", { name: "Start the notes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  // Round 4: with the link down a failed save's Retry could only fail again; it waits with the link's words, as Edit does.
  it("holds a failed save's Retry while the host is away", () => {
    const view = (held: string | null) =>
      render(<NotesView loading={false} text="# Plan" updatedAt={null} saving="failed" why={null} editing draft="# Plan\n\nx" remoteChanged={false} title="T" onRetry={() => {}} held={held} onDone={() => {}} onChange={() => {}} onLoadTheirs={() => {}} />);
    view("The box is offline");
    const retry = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(retry.closest("[data-held]")).not.toBeNull();
    cleanup();
    view(null);
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("loading draws the notes' bones from sample words on the markdown's 22px pitch, with no Edit", () => {
    request.mockImplementationOnce(() => new Promise(() => {}));
    render(<NotesBody session={session} />);
    const loading = document.querySelector<HTMLElement>("[data-region][data-bones]")!;
    expect(loading.getAttribute("aria-busy")).toBe("true");
    const drawing = loading.querySelector<HTMLElement>("[skullet-loading] .leading-\\[22px\\]")!;
    expect(drawing.querySelectorAll("p")).toHaveLength(3);
    expect(document.querySelector('[data-slot="notes-scroller"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit notes" })).toBeNull();
  });

  it("tooltips warming keep the notes' scroller and the editor: the provider holds the top row alone", async () => {
    resetTooltips();
    render(<NotesBody session={session} />);
    await flush();
    const scroller = document.querySelector<HTMLElement>('[data-slot="notes-scroller"]')!;
    scroller.scrollTop = 40;
    await tooltipChunk.load();
    act(() => warmTooltips());
    await flush();
    expect(document.querySelector('[data-slot="notes-scroller"]')).toBe(scroller);
    expect(scroller.scrollTop).toBe(40);
    // The editor too: a warm-up while editing keeps the field and its text.
    resetTooltips();
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    await tooltipChunk.load();
    act(() => warmTooltips());
    await flush();
    expect(screen.getByLabelText("Notes source")).toBe(field);
    resetTooltips();
  });

  it("an empty thread offers to start the notes", async () => {
    request.mockImplementationOnce(() => Promise.resolve({ text: "", updatedAt: null, path: null }));
    render(<NotesBody session={session} />);
    await flush();
    expect(screen.getByText("No notes yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start the notes" }));
    const field = screen.getByLabelText("Notes source") as HTMLTextAreaElement;
    expect(field.value).toBe("## Goal\n\n## Decisions\n\n## State\n\n## Pointers\n\n## Open questions\n");
  });

  it("a failed read says so with Retry in the bones' place, and asks no more until Retry (R1-O1)", async () => {
    request.mockImplementationOnce(() => Promise.reject(new Error("did not answer")));
    const { container, rerender } = render(<NotesBody session={session} />);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't read the notes");
    expect(container.querySelector("[data-bones]")).toBeNull();
    expect(screen.queryByText("No notes yet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit notes" })).toBeNull();
    // A render does not ask the host again: only Retry does.
    rerender(<NotesBody session={{ ...session, title: "Renamed" } as Session} />);
    await flush();
    expect(request.mock.calls.filter(([m]) => m === "session.notes.get")).toHaveLength(1);
    // His Retry: the line he pressed stays, its Retry spinning and focused, with no wait in its place (R3-O1).
    let answer!: () => void;
    request.mockImplementationOnce((method: string) => new Promise((done) => (answer = () => done(method === "session.notes.get" ? { text: "## Goal\n\nShip the notes panel.\n", updatedAt: Date.now(), path: "/p/notes.md" } : null))) as never);
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await flush();
    expect(request.mock.calls.filter(([m]) => m === "session.notes.get")).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toBe("Couldn't read the notes");
    expect(container.querySelector("[data-bones]")).toBeNull();
    expect(retry.isConnected).toBe(true);
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    await act(async () => answer());
    await flush();
    expect(screen.getByTestId("md").textContent).toContain("Ship the notes panel.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("holds a failed read's Retry while the host is away", () => {
    render(<NotesView loading={false} readFailed onRetryRead={() => {}} held="The box is offline" text="" updatedAt={null} saving="idle" editing={false} draft="" remoteChanged={false} title="t" onDone={() => {}} onChange={() => {}} onLoadTheirs={() => {}} />);
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
