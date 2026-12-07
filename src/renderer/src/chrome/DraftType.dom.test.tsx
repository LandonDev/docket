// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadRules } from "@server/shared/rules";

type Row = { id: string; environmentId: string; workspaceId: string | null; threadRules?: ThreadRules | null; draftTitle?: string };
const store = vi.hoisted(() => ({ rows: [] as Row[], preload: 0 }));
vi.mock("../lib/tcserver/store", () => ({
  useSession: (id: string) => store.rows.find((row) => row.id === id),
  sessionStore: { mutate: (fn: (prev: Row[]) => Row[]) => void (store.rows = fn(store.rows)) },
}));
vi.mock("../surfaces/chunks", () => ({
  selectChunk: { preload: () => {}, load: async () => ({}), peek: () => null },
  threadTuneChunk: {
    preload: () => void store.preload++,
    surface: () => (props: { title: string; thread: string; initial: ThreadRules | null | undefined; onSave: (rules: ThreadRules | null) => void; onCancel: () => void }) => (
      <div role="dialog" aria-label={props.title} data-thread={props.thread} data-initial={JSON.stringify(props.initial ?? null)}>
        <button onClick={() => props.onSave({ instructions: "cite every claim" })}>Save</button>
        <button onClick={props.onCancel}>Cancel</button>
      </div>
    ),
  },
}));
vi.mock("./ThreadTypeChip", () => ({
  ThreadTypeChip: ({ types, onChange }: { types?: readonly string[]; onChange: (type: string) => void }) => (
    <button data-testid="other" data-types={types?.join(",")} onClick={() => onChange("planning")} />
  ),
}));

import { DraftType } from "./DraftType";
import { DRAFT_CHOICES, OTHER_THREAD_TYPES, draftChoiceOf } from "../surfaces/threads/threadTypes";

afterEach(() => {
  cleanup();
  store.rows = [];
  store.preload = 0;
});

const mount = (threadType: "chat" | "research" | "planning", onClose = () => {}) =>
  render(<DraftType sessionId="d1" threadType={threadType} master={false} onThreadTypeChange={() => {}} onMasterChange={() => {}} onClose={onClose} />);

describe("the draft's choices (surfaces/threads/threadTypes.ts)", () => {
  it("Chat, Master and Prototype are the three a draft shows: Master a chat born pinned, Prototype a type of its own; every other startable type is behind the other control", () => {
    expect(DRAFT_CHOICES.map((c) => [c.label, c.type, c.master])).toEqual([
      ["Chat", "chat", false],
      ["Master", "chat", true],
      ["Prototype", "prototype", false],
    ]);
    expect(OTHER_THREAD_TYPES).toEqual(["planning", "project-plan", "implementation", "research"]);
    expect(draftChoiceOf("chat", false)).toBe("chat");
    expect(draftChoiceOf("chat", true)).toBe("master");
    // A pin left on a draft of another type means nothing: the type is not a chat.
    expect(draftChoiceOf("planning", true)).toBe(null);
    expect(draftChoiceOf("research", false)).toBe(null);
    // A prototype is no master: a pin left on the draft does not unpick it.
    expect(draftChoiceOf("prototype", false)).toBe("prototype");
    expect(draftChoiceOf("prototype", true)).toBe("prototype");
  });

  it("a pick of Prototype sets the type and takes a Master pick off with it", () => {
    const onThreadTypeChange = vi.fn();
    const onMasterChange = vi.fn();
    render(<DraftType sessionId="d1" threadType="chat" master onThreadTypeChange={onThreadTypeChange} onMasterChange={onMasterChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Prototype" }));
    expect(onThreadTypeChange).toHaveBeenCalledWith("prototype");
    expect(onMasterChange).toHaveBeenCalledWith(false);
  });

  it("the other control is handed those types alone", () => {
    store.rows = [{ id: "d1", environmentId: "local", workspaceId: null }];
    mount("chat");
    expect(screen.getByTestId("other").getAttribute("data-types")).toBe("planning,project-plan,implementation,research");
  });
});

describe("one state a draft", () => {
  it("a type picked from the other control takes a Master pick off with it", () => {
    const onThreadTypeChange = vi.fn();
    const onMasterChange = vi.fn();
    render(<DraftType sessionId="d1" threadType="chat" master onThreadTypeChange={onThreadTypeChange} onMasterChange={onMasterChange} />);
    fireEvent.click(screen.getByTestId("other"));
    expect(onThreadTypeChange).toHaveBeenCalledWith("planning");
    expect(onMasterChange).toHaveBeenCalledWith(false);
    cleanup();
    onMasterChange.mockClear();
    render(<DraftType sessionId="d1" threadType="chat" master={false} onThreadTypeChange={onThreadTypeChange} onMasterChange={onMasterChange} />);
    fireEvent.click(screen.getByTestId("other"));
    expect(onMasterChange).not.toHaveBeenCalled();
  });
});

describe("a research draft's options", () => {
  it("no other type shows them", () => {
    store.rows = [{ id: "d1", environmentId: "local", workspaceId: null }];
    mount("chat");
    expect(screen.queryByRole("button", { name: /options$/ })).toBeNull();
    cleanup();
    mount("planning");
    expect(screen.queryByRole("button", { name: /options$/ })).toBeNull();
  });

  it("a 24px glyph after the type opens the options dialog; Save writes the draft's rules and hands the focus back", async () => {
    store.rows = [{ id: "d1", environmentId: "local", workspaceId: "ws", draftTitle: " Cache survey " }];
    const onClose = vi.fn();
    const view = mount("research", onClose);
    const glyph = screen.getByRole("button", { name: "Research options" });
    expect(glyph.className).toContain("size-6");
    expect(glyph.className.split(" ")).not.toContain("text-foreground");
    // The dialog's chunk warms as the pointer reaches the glyph, not before.
    expect(store.preload).toBe(0);
    fireEvent.pointerEnter(glyph);
    expect(store.preload).toBe(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => void fireEvent.click(glyph));
    const dialog = screen.getByRole("dialog", { name: "Research options" });
    expect(dialog.getAttribute("data-thread")).toBe("Cache survey");
    expect(dialog.getAttribute("data-initial")).toBe("null");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(store.rows[0]!.threadRules).toEqual({ instructions: "cite every claim" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    // Holding options, the glyph reads in the foreground.
    view.rerender(<DraftType sessionId="d1" threadType="research" master={false} onThreadTypeChange={() => {}} onMasterChange={() => {}} onClose={onClose} />);
    expect(screen.getByRole("button", { name: "Research options" }).className.split(" ")).toContain("text-foreground");
  });

  it("an unnamed draft's dialog says New thread under its title", async () => {
    store.rows = [{ id: "d1", environmentId: "local", workspaceId: null }];
    mount("research");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Research options" })));
    expect(screen.getByRole("dialog").getAttribute("data-thread")).toBe("New thread");
  });
});
