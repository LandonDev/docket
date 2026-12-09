// @vitest-environment jsdom
/**
 * Council 5 S F4.1: while a file goes up to the thread's host, Send is held (another press would do nothing);
 * the chip's progress is what shows the work underway.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));
const h = vi.hoisted(() => ({ release: (_: unknown) => {} }));
vi.mock("../lib/attachmentUpload", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/attachmentUpload")>();
  return {
    ...real,
    needsUpload: () => true,
    uploadAttachments: ({ files }: { files: unknown[] }) => new Promise((resolve) => (h.release = () => resolve(files))),
  };
});

import { Composer } from "./Composer";
import { saveComposerDraft } from "../lib/composerDrafts";
import { addContextChip, contextChipsOf } from "../work/canvas/chips";

afterEach(cleanup);

describe("an upload under way", () => {
  it("holds Send until the files have gone up", async () => {
    saveComposerDraft("chat-uploading", {
      segments: [{ text: "read this" }],
      attachments: [{ id: "f1", name: "notes.txt", kind: "file", mimeType: "text/plain", size: 10, path: "/Users/me/notes.txt", environmentId: "mac" }],
    });
    const onSubmit = vi.fn();
    const view = render(
      <Composer
        focused={false}
        harness="claude"
        model="claude-opus-5-5"
        runtimeMode={"supervised" as never}
        executionCwd="/jobs/app"
        cwd="/jobs/app"
        sessionId="chat-uploading"
        onFocus={() => {}}
        onCwdChange={() => {}}
        onModelChange={() => {}}
        onRuntimeModeChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const send = () => view.getByRole("button", { name: /^Send/ }) as HTMLButtonElement;
    expect(send().disabled).toBe(false);
    const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    expect(send().disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => {
      h.release(undefined);
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
  it("sends the words and files of the press: what he types or adds while they go up stays in the box, as the next message", async () => {
    saveComposerDraft("chat-uploading-2", {
      segments: [{ text: "read this" }],
      attachments: [{ id: "f1", name: "notes.txt", kind: "file", mimeType: "text/plain", size: 10, path: "/Users/me/notes.txt", environmentId: "mac" }],
    });
    const onSubmit = vi.fn();
    const view = render(
      <Composer
        focused={false}
        harness="claude"
        model="claude-opus-5-5"
        runtimeMode={"supervised" as never}
        executionCwd="/jobs/app"
        cwd="/jobs/app"
        sessionId="chat-uploading-2"
        onFocus={() => {}}
        onCwdChange={() => {}}
        onModelChange={() => {}}
        onRuntimeModeChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    expect(onSubmit).not.toHaveBeenCalled();
    // While the file goes up he types on: the field is live.
    await act(async () => {
      field.textContent = "read this and then the appendix";
      fireEvent.input(field);
    });
    await act(async () => {
      h.release(null);
    });
    // The message is the press's words, never the later ones.
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toBe("read this");
    expect((onSubmit.mock.calls[0][1] as { id: string }[]).map((file) => file.id)).toEqual(["f1"]);
    // And what he typed since is still his, in the box.
    expect(field.textContent).toBe("and then the appendix");
  });

  it("keeps a chip typed while the files go up as a chip, and clears a shorter copy of the words that went", async () => {
    const mount = (id: string) => {
      saveComposerDraft(id, {
        segments: [{ text: "read this" }],
        attachments: [{ id: "f1", name: "notes.txt", kind: "file", mimeType: "text/plain", size: 10, path: "/Users/me/notes.txt", environmentId: "mac" }],
      });
      const onSubmit = vi.fn();
      const view = render(
        <Composer
          focused={false}
          harness="claude"
          model="claude-opus-5-5"
          runtimeMode={"supervised" as never}
          executionCwd="/jobs/app"
          cwd="/jobs/app"
          sessionId={id}
          onFocus={() => {}}
          onCwdChange={() => {}}
          onModelChange={() => {}}
          onRuntimeModeChange={() => {}}
          onSubmit={onSubmit}
        />,
      );
      return { view, onSubmit, field: view.container.querySelector<HTMLElement>("[data-composer-input]")! };
    };
    const send = async (field: HTMLElement, typed: string) => {
      await act(async () => {
        fireEvent.keyDown(field, { key: "Enter" });
      });
      await act(async () => {
        field.innerHTML = typed;
        fireEvent.input(field);
      });
      await act(async () => {
        h.release(null);
      });
    };
    const a = mount("chat-uploading-3");
    await send(a.field, 'read this, then <span data-token="/linear" data-name="linear" contenteditable="false">Linear</span>');
    expect(a.onSubmit.mock.calls[0][0]).toBe("read this");
    const chip = a.field.querySelector<HTMLElement>("[data-token]");
    expect(chip?.dataset.token).toBe("/linear");
    expect(a.field.textContent).toContain("then");
    cleanup();
    const b = mount("chat-uploading-4");
    await send(b.field, "read th");
    expect(b.onSubmit.mock.calls[0][0]).toBe("read this");
    expect(b.field.textContent).toBe("");
  });

  // Round 3 (R3-S1): in a Work thread a task picked with @ while the file went up left with the first message.
  it("sends the Work chips of the press; a chip picked while the files go up stays for the next message", async () => {
    const id = "chat-uploading-5";
    saveComposerDraft(id, {
      segments: [{ text: "read this" }],
      attachments: [{ id: "f1", name: "notes.txt", kind: "file", mimeType: "text/plain", size: 10, path: "/Users/me/notes.txt", environmentId: "mac" }],
    });
    const task = { kind: "task", label: "Book the ballroom", ref: { at: "lifeos", table: "tasks", id: "k1" } } as const;
    const mail = { kind: "mail", label: "Re: the ballroom", ref: { at: "lifeos", table: "mailThreads", id: "m1" } } as const;
    addContextChip(id, task);
    const onSubmit = vi.fn();
    const view = render(
      <Composer
        focused={false}
        harness="claude"
        model="claude-opus-5-5"
        runtimeMode={"supervised" as never}
        executionCwd="/jobs/app"
        cwd="/jobs/app"
        sessionId={id}
        onFocus={() => {}}
        onCwdChange={() => {}}
        onModelChange={() => {}}
        onRuntimeModeChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const field = view.container.querySelector<HTMLElement>("[data-composer-input]")!;
    await act(async () => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    // While it goes up he picks a mail with @: the chip row gains it.
    await act(async () => {
      addContextChip(id, mail);
    });
    await act(async () => {
      h.release(null);
    });
    const sent = onSubmit.mock.calls[0][0] as string;
    expect(sent).toContain("Book the ballroom");
    expect(sent).not.toContain("Re: the ballroom");
    expect(contextChipsOf(id)).toEqual([mail]);
  });
});
