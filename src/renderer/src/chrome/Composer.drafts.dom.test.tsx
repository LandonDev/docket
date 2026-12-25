// @vitest-environment jsdom
/**
 * A project's remembered draft keeps what its composer held: text and @
 * chips typed into it come back after the composer unmounts and mounts
 * again, and after localStorage is read again (a relaunch). A sent thread
 * still keeps its text through composerDrafts.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";
import { projectDrafts, type DraftRecord } from "../lib/projectDrafts";
import { keptComposerDraft, saveComposerDraft, takeComposerDraft } from "../lib/composerDrafts";

const record: DraftRecord = {
  id: "draft-1",
  environmentId: "local",
  projectId: "p1",
  workspaceId: "w1",
  cwd: "/work/alpha",
  harness: "claude",
  model: "claude-opus-5-5",
  modelSettings: {},
  runtimeMode: "supervised" as DraftRecord["runtimeMode"],
  threadType: "chat",
  threadRules: null,
  segments: [],
  attachments: [],
  seenAt: 0,
};

function mount(sessionId: string, onSubmit: (text: string) => void = () => {}) {
  const view = render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode={"supervised" as DraftRecord["runtimeMode"]}
      executionCwd="/work/alpha"
      cwd="/work/alpha"
      sessionId={sessionId}
      projectId="p1"
      onFocus={() => {}}
      onCwdChange={() => {}}
      onModelChange={() => {}}
      onRuntimeModeChange={() => {}}
      onSubmit={onSubmit}
    />,
  );
  const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
  return { ...view, field };
}

function type(field: HTMLElement, text: string) {
  act(() => {
    field.append(document.createTextNode(text));
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  projectDrafts.reload();
});
afterEach(cleanup);

describe("Composer and the project's remembered draft", () => {
  it("brings typed text back after an unmount and after a reload", () => {
    projectDrafts.put("p1", record);
    const first = mount("draft-1");
    type(first.field, "fix the login flow");
    first.unmount();
    expect(projectDrafts.get("p1")!.segments).toEqual([{ text: "fix the login flow" }]);

    const second = mount("draft-1");
    expect(second.field.textContent).toBe("fix the login flow");
    second.unmount();

    projectDrafts.flush();
    projectDrafts.reload();
    const third = mount("draft-1");
    expect(third.field.textContent).toBe("fix the login flow");
  });

  it("restores an @ chip the record holds", () => {
    const chip = { chip: { token: "@src/app.ts", name: "app.ts" } } as never;
    projectDrafts.put("p1", { ...record, segments: [{ text: "look at " }, chip] });
    const view = mount("draft-1");
    expect(view.field.textContent).toContain("look at");
    expect(view.field.querySelector("[data-token=\"@src/app.ts\"]")).not.toBeNull();
    view.unmount();
    expect(projectDrafts.get("p1")!.segments[1]).toEqual(chip);
  });

  it("writes while typing, before any unmount", () => {
    vi.useFakeTimers();
    try {
      projectDrafts.put("p1", record);
      const view = mount("draft-1");
      type(view.field, "half a thought");
      act(() => vi.advanceTimersByTime(400));
      expect(projectDrafts.get("p1")!.segments).toEqual([{ text: "half a thought" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a thread's unsent words for the window in the quiet after a keystroke, for a page loaded again", () => {
    vi.useFakeTimers();
    try {
      sessionStorage.clear();
      const view = mount("thread-10");
      type(view.field, "half a thought");
      // nothing on the keystroke itself
      act(() => vi.advanceTimersByTime(100));
      expect(keptComposerDraft("thread-10")).toBeUndefined();
      act(() => vi.advanceTimersByTime(300));
      expect(keptComposerDraft("thread-10")).toEqual({ segments: [{ text: "half a thought" }], attachments: [] });
      // a page loaded again has no box and no draft in memory: the thread's composer starts from what the window kept
      view.unmount();
      takeComposerDraft("thread-10");
      const send = vi.fn();
      const reloaded = mount("thread-10", send);
      expect(reloaded.field.textContent).toBe("half a thought");
      // a second box for the same thread does not write them again
      expect(mount("thread-10").field.textContent).toBe("");
      // sent once, and no reload after that brings them back
      act(() => void fireEvent.keyDown(reloaded.field, { key: "Enter" }));
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]![0]).toBe("half a thought");
      act(() => vi.advanceTimersByTime(400));
      cleanup();
      takeComposerDraft("thread-10");
      expect(mount("thread-10").field.textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a sent thread's text in composerDrafts, never in a record", () => {
    saveComposerDraft("thread-9", { segments: [{ text: "follow-up" }], attachments: [] });
    const view = mount("thread-9");
    expect(view.field.textContent).toBe("follow-up");
    type(view.field, " more");
    view.unmount();
    expect(projectDrafts.keyOfDraft("thread-9")).toBeNull();
    const again = mount("thread-9");
    expect(again.field.textContent).toBe("follow-up more");
  });
});
