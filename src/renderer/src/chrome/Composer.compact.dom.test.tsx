// @vitest-environment jsdom
/**
 * Lane B2: /compact typed into a busy thread waits its turn as the command,
 * and ⌥⏎ is "Compact, then send", idle or mid-turn, on a thread whose
 * harness compacts.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("../lib/harness/registry", async (original) => ({ ...(await original<typeof import("../lib/harness/registry")>()), isLiveHarness: () => true }));

import type { ComponentProps } from "react";
import type { SessionMeta } from "../lib/tcserver/types";
import { registry } from "../lib/connection";
import { sessionStore } from "../lib/tcserver/store";
import { workComposerChunk } from "../surfaces/chunks";
import { Composer } from "./Composer";

const META = {
  environmentId: "local", id: "thread-1", parentId: null, projectId: "p1", workspaceId: "w1", threadType: "chat",
  planPath: null, provider: "claude", model: "claude-opus-5-5", reasoning: "high", agentType: "implementer", title: "t", cwd: "/jobs/site",
  status: "idle", pinned: false, archived: false, permission: "supervised", fast: false, ultrafast: false,
  context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null, nativeId: null, createdAt: 1, updatedAt: 2,
} as unknown as SessionMeta;

beforeEach(() => {
  vi.spyOn(registry, "environment").mockImplementation((id) => ({ id, name: "This Mac", routes: [], credentialRef: null }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(text: string, props: Partial<ComponentProps<typeof Composer>> = {}) {
  const onSubmit = vi.fn();
  const view = render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode={"supervised" as never}
      executionCwd="/jobs/site"
      cwd="/jobs/site"
      sessionId="thread-1"
      onFocus={() => {}}
      onCwdChange={() => {}}
      onModelChange={() => {}}
      onRuntimeModeChange={() => {}}
      onSubmit={onSubmit}
      {...props}
    />,
  );
  const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
  act(() => {
    field.append(document.createTextNode(text));
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const intent = () => view.container.querySelector("[data-intent]")?.getAttribute("data-intent");
  return { field, onSubmit, intent };
}

describe("/compact into a busy thread", () => {
  it("is Queue on the button and queues on Enter, though Enter steers by default", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    const { field, onSubmit, intent } = mount("/compact", { busy: true });
    expect(intent()).toBe("queue");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSubmit.mock.calls[0].slice(0, 3)).toEqual(["/compact", [], "queue"]);
  });
});

describe("a /compact waiting in the queue", () => {
  it("makes the next message mid-turn a Queue, never a steer past it", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    vi.spyOn(sessionStore, "queueOf").mockReturnValue([{ id: "q1", text: "/compact", ts: 1 }] as never);
    const { field, onSubmit, intent } = mount("then this", { busy: true });
    expect(intent()).toBe("queue");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSubmit.mock.calls[0].slice(0, 3)).toEqual(["then this", [], "queue"]);
  });
});

describe("Compact, then send", () => {
  it("/compact typed with ⌥⏎ is the command once, never twice", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    const { field, onSubmit } = mount("/compact", { busy: true });
    fireEvent.keyDown(field, { key: "Enter", altKey: true });
    expect(onSubmit.mock.calls[0].slice(0, 3)).toEqual(["/compact", [], "queue"]);
  });

  it("⌥⏎ on a thread whose harness compacts, idle or busy", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    const busy = mount("ship it", { busy: true });
    fireEvent.keyDown(busy.field, { key: "Enter", altKey: true });
    expect(busy.onSubmit.mock.calls[0].slice(0, 3)).toEqual(["ship it", [], "compact"]);
    cleanup();
    vi.spyOn(sessionStore, "metaOf").mockReturnValue(META);
    const idle = mount("ship it");
    fireEvent.keyDown(idle.field, { key: "Enter", altKey: true });
    expect(idle.onSubmit.mock.calls[0].slice(0, 3)).toEqual(["ship it", [], "compact"]);
  });

  it("is a plain send where the harness cannot compact, and on a draft", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, provider: "cursor" });
    const cursor = mount("ship it", { harness: "cursor" });
    fireEvent.keyDown(cursor.field, { key: "Enter", altKey: true });
    expect(cursor.onSubmit.mock.calls[0].slice(0, 3)).toEqual(["ship it", [], "send"]);
    cleanup();
    vi.spyOn(sessionStore, "metaOf").mockReturnValue(null as never);
    const draft = mount("ship it");
    fireEvent.keyDown(draft.field, { key: "Enter", altKey: true });
    expect(draft.onSubmit.mock.calls[0].slice(0, 3)).toEqual(["ship it", [], "send"]);
  });
});

describe("Compact beside the meter", () => {
  const compactNow = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-compact-now]");

  it("queues /compact mid-turn past 30%, leaving his words in the field, first of the row's right-hand controls", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    const { field, onSubmit } = mount("half a thought", { busy: true, context: { used: 120_000, window: 200_000 } });
    const bar = document.querySelector<HTMLElement>("[data-composer-bar]")!;
    const button = compactNow(bar)!;
    expect(button.dataset.compactNow).toBe("queue");
    expect(button.parentElement!.firstElementChild).toBe(button);
    expect(button.compareDocumentPosition(bar.querySelector("[data-context-meter]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(onSubmit.mock.calls[0]).toEqual(["/compact", [], "queue", { command: true }]);
    expect(field.textContent).toBe("half a thought");
  });

  it("is absent at 30% and below, and where the harness cannot compact", () => {
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, status: "running" });
    mount("", { busy: true, context: { used: 60_000, window: 200_000 } });
    expect(compactNow(document.body)).toBeNull();
    cleanup();
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, provider: "cursor", status: "running" });
    mount("", { busy: true, harness: "cursor", context: { used: 120_000, window: 200_000 } });
    expect(compactNow(document.body)).toBeNull();
    cleanup();
    // Idle OpenCode reports a window but its driver cannot compact.
    vi.spyOn(sessionStore, "metaOf").mockReturnValue({ ...META, provider: "opencode" });
    mount("", { harness: "opencode", context: { used: 120_000, window: 200_000 } });
    expect(compactNow(document.body)).toBeNull();
  });

  it("draws on a Work row too, before the meter, and compacts now when idle", async () => {
    await workComposerChunk.load();
    vi.spyOn(sessionStore, "metaOf").mockReturnValue(META);
    mount("", { work: true, draftRow: false, context: { used: 120_000, window: 200_000 } });
    const bar = (await screen.findByText("Compact")).closest<HTMLElement>("[data-work-row]")!;
    const button = compactNow(bar)!;
    expect(button.dataset.compactNow).toBe("now");
    expect(button.compareDocumentPosition(bar.querySelector("[data-context-meter]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
