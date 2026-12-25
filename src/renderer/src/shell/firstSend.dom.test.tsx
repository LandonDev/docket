// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "../chrome/Composer";
import { draftPicks, projectDrafts } from "../lib/projectDrafts";
import { newSession } from "../lib/session";
import { sessionStore, useSession } from "../lib/tcserver/store";
import * as attachments from "../lib/attachments";
import { keptComposerDraft, takeComposerDraft } from "../lib/composerDrafts";
import { segmentsText, serializeComposer } from "../lib/composerText";
import { chipPort } from "../lib/contextChips";
import { appendPreparingHandoff } from "../lib/handoff";
import * as harness from "../lib/harness";
import { registry } from "../lib/connection";
import { useSessionActions } from "../surfaces/threadChat";
import { addContextChip, contextChipsOf, resetContextChips } from "../work/canvas/chips";
import { installProjectDraftWriter } from "../stores/subscriptions";
import { wireMeta } from "../test/fakeMetaLink";
import { AppShell } from "./AppShell";

vi.mock("../lib/native", async (original) => ({
  ...await original<typeof import("../lib/native")>(),
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
  tray: { onOpen: vi.fn(), onOpenFile: vi.fn() },
  invoke: async () => {},
  listen: async () => () => {},
  listenForReveal: () => () => {},
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetContextChips();
  projectDrafts.clear("loose:");
  sessionStore.reset();
});

async function submitDraft({ fileOnly = false, early, preparing = false }: { fileOnly?: boolean; early?: "offline" | "handoff" | "thread-handoff"; preparing?: boolean } = {}) {
  const draft = { ...newSession("local"), draftTitle: "Check rates", draftMaster: true, threadType: "chat" as const, threadRules: { instructions: "Check dates" } };
  const { id } = draft;
  const existing = early === "thread-handoff";
  if (existing) sessionStore.adopt({ ...wireMeta(id), environmentId: "local", status: "idle" }, { created: true });
  sessionStore.mutate([early === "handoff" || existing ? appendPreparingHandoff(draft, "codex", "claude") : draft]);
  if (early === "offline") vi.spyOn(harness, "isLiveHarness").mockReturnValue(false);
  const file = { kind: "file" as const, id: "f", name: "prices.csv", path: "/prices.csv", size: 14, mimeType: "text/csv" };
  if (!existing) projectDrafts.put("loose:", { ...draftPicks(draft), segments: [], attachments: [file] });
  const task = { kind: "task", label: "Book a room", ref: { at: "lifeos", table: "tasks", id: "t" } } as const;
  if (!fileOnly && !existing) addContextChip(id, task);
  let refuse!: (err: Error) => void;
  const request = vi.fn(() => new Promise<never>((_, reject) => { refuse = reject; }));
  vi.spyOn(registry, "linkOf").mockReturnValue({ environmentId: "local", request } as unknown as ReturnType<typeof registry.linkOf>);
  function Split() {
    const { onSubmit } = useSessionActions();
    // SessionPane moves the composer between EmptySession and ThreadView.
    const empty = useSession(id)?.blocks.length === 0;
    return <>
      <section data-session-drop={id}>
        <Composer key={empty ? "draft" : "thread"} focused={false} harness={draft.harness} model={draft.model} runtimeMode={draft.runtimeMode}
          executionCwd="~" cwd="~" sessionId={id} onFocus={() => {}} onCwdChange={() => {}} onModelChange={() => {}}
          onRuntimeModeChange={() => {}} onSubmit={(text, files) => onSubmit(id, text, files)} />
      </section>
      <section data-session-drop="other"><div data-composer-input="" tabIndex={0}>Other</div></section>
    </>;
  }
  const { container } = render(<AppShell Layout={Split} />);
  const field = () => container.querySelector<HTMLElement>("[data-composer-input]")!;
  const other = container.querySelector<HTMLElement>('[data-session-drop="other"] [data-composer-input]')!;
  field().textContent = fileOnly ? "" : "Check the price";
  fireEvent.input(field());
  await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
  if (!early && !preparing) {
    expect(request).toHaveBeenCalledWith("session.create", expect.objectContaining(fileOnly ? { id } : { id, about: task }));
    expect(field().textContent).toBe("");
  }
  return { container, field, other, id, draft, file, task, request, refuse };
}

it("returns a refused first send to its own split with its original words, chips and picks", async () => {
  const { container, field, other, id, draft, file, task, request, refuse } = await submitDraft();
  field().textContent = "Later";
  fireEvent.input(field());
  other.focus();
  await act(async () => refuse(new Error("refused: no permission")));
  expect(field().textContent).toContain("Check the price");
  expect(field().textContent).toContain("Later");
  expect(field().textContent).not.toContain("About this task");
  expect(contextChipsOf(id)).toEqual([task]);
  expect(projectDrafts.get("loose:")).toMatchObject({ title: "Check rates", master: true, attachments: [file], threadRules: draft.threadRules, threadType: "chat" });
  expect(container.textContent).toContain(file.name);
  expect(container.textContent).toContain("Not sent");
  expect(sessionStore.get(id)?.blocks).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
  expect(other.textContent).toBe("Other");
  expect(document.activeElement).toBe(other);
});

it("clears the draft when the host creates the thread and never restores it on a later turn error", async () => {
  const { id, field, refuse } = await submitDraft();
  act(() => sessionStore.adopt({ ...wireMeta(id), environmentId: "local" }, { created: true }));
  expect(projectDrafts.get("loose:")).toBeUndefined();
  await act(async () => refuse(new Error("provider failed")));
  expect(field().textContent).toBe("");
  expect(contextChipsOf(id)).toEqual([]);
});

it("can retry a refused file with no text or chip", async () => {
  const { container, file, refuse } = await submitDraft({ fileOnly: true });
  await act(async () => refuse(new Error("not connected")));
  expect(container.textContent).toContain(file.name);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label^="Send"]')?.disabled).toBe(false);
});

it("does not offer a sent message again after reloading before the create reply", () => {
  const draft = newSession("local");
  const { id } = draft;
  projectDrafts.put("loose:", { ...draftPicks(draft), segments: [], attachments: [] });
  projectDrafts.holdSend("loose:", "Send just once", []);
  projectDrafts.reload();
  expect(projectDrafts.get("loose:")?.segments).toEqual([{ text: "Send just once" }]);

  sessionStore.adopt({ ...wireMeta(id), environmentId: "local", status: "idle" }, { created: true });
  const stop = installProjectDraftWriter();
  const send = vi.fn();
  try {
    const view = render(
      <Composer focused={false} harness={draft.harness} model={draft.model} runtimeMode={draft.runtimeMode}
        executionCwd="~" cwd="~" sessionId={id} onFocus={() => {}} onCwdChange={() => {}} onModelChange={() => {}}
        onRuntimeModeChange={() => {}} onSubmit={send} />,
    );
    const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
    expect(field.textContent).toBe("");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    view.unmount();
    projectDrafts.flush();
    projectDrafts.reload();
    expect(projectDrafts.get("loose:")).toBeUndefined();
  } finally {
    stop();
  }
});

it.each(["offline", "handoff"] as const)("keeps the first press intact when the shell refuses it (%s)", async early => {
  const { id, request, task, field, container, file } = await submitDraft({ early });
  expect(request).not.toHaveBeenCalled();
  expect(field().textContent).toBe("Check the price");
  expect(container.textContent).toContain(file.name);
  expect(container.textContent).toContain("Not sent");
  expect(contextChipsOf(id)).toEqual([task]);
  expect(chipPort.get()?.submittedText?.(id)).toBeUndefined();
  expect(sessionStore.get(id)?.blocks.some(b => b.role === "user")).toBe(false);
  expect(projectDrafts.keyOfDraft(id)).toBe("loose:");
});

it("keeps the words in an existing thread while its handoff is being prepared", async () => {
  const { id, field, request, container } = await submitDraft({ early: "thread-handoff" });
  expect(sessionStore.isDraft(id)).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(field().textContent).toBe("Check the price");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Not sent: the handoff is still being prepared");
});

it("ignores a second Enter while a first message with a file awaits creation", async () => {
  const { id, field, request, refuse, task } = await submitDraft();
  const later = { ...task, label: "Next task", ref: { ...task.ref, id: "next" } };
  act(() => addContextChip(id, later));
  field().textContent = "Later";
  fireEvent.input(field());
  await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
  expect(request).toHaveBeenCalledOnce();
  expect(field().textContent).toBe("Later");
  expect(contextChipsOf(id)).toEqual([later]);
  await act(async () => refuse(new Error("not connected")));
  expect(serializeComposer(field())).toBe("Check the price\n\nLater");
  expect(contextChipsOf(id)).toEqual([task, later]);
});

it("gives a refused first message and the words after it back once after a reload, and nothing once they are sent", async () => {
  const { id, field, refuse } = await submitDraft();
  field().textContent = "Later";
  fireEvent.input(field());
  // the quiet after a keystroke: the window keeps the words typed since
  await act(() => new Promise((done) => setTimeout(done, 350)));
  expect(segmentsText(keptComposerDraft(id)!.segments)).toBe("Later");
  await act(async () => refuse(new Error("not connected")));
  expect(serializeComposer(field())).toBe("Check the price\n\nLater");
  await act(() => new Promise((done) => setTimeout(done, 350)));

  // the page is loaded again: no box, nothing in memory
  const draft = sessionStore.get(id)!;
  const box = (onSubmit: (text: string) => void) => render(
    <Composer focused={false} harness={draft.harness} model={draft.model} runtimeMode={draft.runtimeMode}
      executionCwd="~" cwd="~" sessionId={id} onFocus={() => {}} onCwdChange={() => {}} onModelChange={() => {}}
      onRuntimeModeChange={() => {}} onSubmit={onSubmit} />,
  ).container.querySelector<HTMLElement>("[data-composer-input]")!;
  const reload = () => {
    cleanup();
    takeComposerDraft(id);
    projectDrafts.flush();
    projectDrafts.reload();
  };
  reload();
  const send = vi.fn();
  const again = box(send);
  expect(serializeComposer(again)).toBe("Check the price\n\nLater");
  act(() => void fireEvent.keyDown(again, { key: "Enter" }));
  expect(send).toHaveBeenCalledOnce();
  expect(keptComposerDraft(id)).toBeUndefined();
});

it("keeps a second Enter from replacing the first message during attachment preparation", async () => {
  let fail!: (error: Error) => void;
  const prepare = vi.spyOn(attachments, "prepareAttachments").mockImplementation(
    () => new Promise<never>((_, reject) => { fail = reject; }),
  );
  const { field, request } = await submitDraft({ preparing: true });
  field().textContent = "Next";
  fireEvent.input(field());
  fireEvent.keyDown(field(), { key: "Enter" });
  expect(prepare).toHaveBeenCalledOnce();
  await act(async () => fail(new Error("file unavailable")));
  expect(serializeComposer(field())).toBe("Check the price\n\nNext");
  expect(request).not.toHaveBeenCalled();
});
