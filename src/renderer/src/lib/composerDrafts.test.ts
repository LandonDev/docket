import { describe, expect, it } from "vitest";
import { borrowComposerDraft, draftField, giveComposerFiles, registerDraftField, saveComposerDraft, takeComposerDraft, takeComposerFiles } from "./composerDrafts";
import type { Attachment } from "./session";

const zip: Attachment = { id: "z", name: "site.zip", kind: "file", size: 1 };

describe("files handed to a thread's composer", () => {
  it("go to the mounted composer at once, else wait in its draft for the next mount", () => {
    const took: Attachment[][] = [];
    const release = takeComposerFiles("s1", (files) => took.push(files));
    giveComposerFiles("s1", [zip]);
    expect(took).toEqual([[zip]]);
    expect(takeComposerDraft("s1")).toBeUndefined();
    release();
    giveComposerFiles("s1", [zip]);
    expect(took).toHaveLength(1);
    expect(takeComposerDraft("s1")).toEqual({ segments: [], attachments: [zip] });
  });
});

it("routes files back to a covered field and never revives a field that has closed", () => {
  const seen: string[] = [];
  const stop = takeComposerFiles("stack", () => seen.push("first"));
  const dismiss = takeComposerFiles("stack", () => seen.push("second"));
  giveComposerFiles("stack", [zip]);
  dismiss();
  giveComposerFiles("stack", [zip]);
  const close = takeComposerFiles("stack", () => seen.push("third"));
  stop();
  close();
  giveComposerFiles("stack", [zip]);
  expect(seen).toEqual(["second", "first"]);
  expect(takeComposerDraft("stack")?.attachments).toEqual([zip]);
});

it("keeps edits for the next mount when the covered owner closes during a handoff", () => {
  const draft = { segments: [{ text: "first" }], attachments: [zip] };
  const close = registerDraftField("handoff", {
    take: () => draft,
    hasChips: () => true,
    restore: () => { throw Error("The owner closed"); },
  });
  const release = borrowComposerDraft("handoff")!;
  expect(takeComposerDraft("handoff")).toEqual(draft);
  close();
  const edited = { ...draft, segments: [{ text: "edited" }] };
  saveComposerDraft("handoff", edited);
  release();
  expect(draftField("handoff")).toBeUndefined();
  expect(takeComposerDraft("handoff")).toEqual(edited);
});

it("keeps a stored draft when a borrow finds the owner empty, and puts it before an owner's words", () => {
  const stored = { segments: [{ text: "stored" }], attachments: [zip] };
  let mine = { segments: [{ text: "" }], attachments: [] as Attachment[] };
  const close = registerDraftField("merge", { take: () => mine, hasChips: () => false, restore: () => {} });
  saveComposerDraft("merge", stored);
  borrowComposerDraft("merge");
  expect(takeComposerDraft("merge")).toEqual(stored);

  mine = { segments: [{ text: "mine" }], attachments: [] };
  saveComposerDraft("merge", stored);
  borrowComposerDraft("merge");
  expect(takeComposerDraft("merge")).toEqual({
    segments: [{ text: "stored" }, { text: "\n\n" }, { text: "mine" }],
    attachments: [zip],
  });
  close();
});
