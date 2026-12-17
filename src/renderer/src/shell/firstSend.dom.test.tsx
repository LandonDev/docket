// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "../chrome/Composer";
import { draftPicks, projectDrafts } from "../lib/projectDrafts";
import { newSession } from "../lib/session";
import { sessionStore, useSession } from "../lib/tcserver/store";
import { registry } from "../lib/connection";
import { useSessionActions } from "../surfaces/threadChat";
import { addContextChip, contextChipsOf, resetContextChips } from "../work/canvas/chips";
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

async function submitDraft(fileOnly = false) {
  const draft = { ...newSession("local"), draftTitle: "Check rates", draftMaster: true, threadType: "chat" as const, threadRules: { instructions: "Check dates" } };
  const { id } = draft;
  sessionStore.mutate([draft]);
  const file = { kind: "file" as const, id: "f", name: "prices.csv", path: "/prices.csv", size: 14, mimeType: "text/csv" };
  projectDrafts.put("loose:", { ...draftPicks(draft), segments: [], attachments: [file] });
  const task = { kind: "task", label: "Book a room", ref: { at: "lifeos", table: "tasks", id: "t" } } as const;
  if (!fileOnly) addContextChip(id, task);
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
  expect(request).toHaveBeenCalledWith("session.create", expect.objectContaining(fileOnly ? { id } : { id, about: task }));
  expect(field().textContent).toBe("");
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
  const { container, file, refuse } = await submitDraft(true);
  await act(async () => refuse(new Error("not connected")));
  expect(container.textContent).toContain(file.name);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label^="Send"]')?.disabled).toBe(false);
});
