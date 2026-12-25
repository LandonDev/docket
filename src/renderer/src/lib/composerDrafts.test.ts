import { afterEach, describe, expect, it, vi } from "vitest";
import { borrowComposerDraft, draftField, dropKeptDraft, giveComposerFiles, keepComposerDraft, KEPT_MAX, keptComposerDraft, noteComposerSent, registerDraftField, saveComposerDraft, takeComposerDraft, takeComposerFiles } from "./composerDrafts";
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

describe("a thread's unsent words across a reload of the window", () => {
  /** The window's sessionStorage, which outlives a reload of its page. */
  function windowStore(): Map<string, string> {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      get length() {
        return kept.size;
      },
      key: (i: number) => [...kept.keys()][i] ?? null,
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    return kept;
  }
  afterEach(() => vi.unstubAllGlobals());

  it("are kept as he types and given back to the thread's next composer, with nothing in memory", () => {
    windowStore();
    keepComposerDraft("r1", { segments: [{ text: "half a thought" }], attachments: [] });
    // the page was loaded again: no draft in memory, the window still holds the words
    expect(takeComposerDraft("r1")).toEqual({ segments: [{ text: "half a thought" }], attachments: [] });
    // still kept after the take: the box holds them, and a second reload must bring them back too
    expect(keptComposerDraft("r1")).toEqual({ segments: [{ text: "half a thought" }], attachments: [] });
  });

  it("are not given out a second time while the thread's box is open", () => {
    windowStore();
    const words = { segments: [{ text: "half a thought" }], attachments: [] };
    keepComposerDraft("r5", words);
    const close = registerDraftField("r5", { hasChips: () => false, restore: () => {} });
    expect(takeComposerDraft("r5")).toBeUndefined();
    // the box's own words, put in memory by its page, still pass
    saveComposerDraft("r5", words);
    expect(takeComposerDraft("r5")).toEqual(words);
    close();
    expect(takeComposerDraft("r5")).toEqual(words);
  });

  it("keep files that have a path without their bytes, and never pasted bytes", () => {
    const kept = windowStore();
    const onDisk = { id: "a", name: "plan.md", kind: "file", size: 3, path: "/p/plan.md", data: "QUJD", previewUrl: "blob:x" } as unknown as Attachment;
    const pasted = { id: "b", name: "shot.png", kind: "image", size: 9, data: "AAAA" } as unknown as Attachment;
    keepComposerDraft("r2", { segments: [{ text: "see" }], attachments: [onDisk, pasted] });
    const body = [...kept.values()].join("");
    expect(body).not.toContain("QUJD");
    expect(body).not.toContain("AAAA");
    expect(body).not.toContain("blob:");
    expect(keptComposerDraft("r2")?.attachments).toEqual([{ id: "a", name: "plan.md", kind: "file", size: 3, path: "/p/plan.md" }]);
  });

  it("go when the box is emptied, when the message is sent, and when the pane leaves empty", () => {
    const kept = windowStore();
    keepComposerDraft("r3", { segments: [{ text: "words" }], attachments: [] });
    keepComposerDraft("r3", { segments: [{ text: "  " }], attachments: [] });
    expect(kept.size).toBe(0);
    keepComposerDraft("r3", { segments: [{ text: "words" }], attachments: [] });
    noteComposerSent("r3", "words");
    expect(kept.size).toBe(0);
    saveComposerDraft("r3", { segments: [{ text: "left in the box" }], attachments: [] });
    expect(keptComposerDraft("r3")).toEqual({ segments: [{ text: "left in the box" }], attachments: [] });
    saveComposerDraft("r3", { segments: [], attachments: [] });
    expect(kept.size).toBe(0);
    dropKeptDraft("r3");
  });

  it("hold the newest threads only, and read a spoiled record as nothing", () => {
    const kept = windowStore();
    const now = vi.spyOn(Date, "now");
    for (let i = 0; i < KEPT_MAX + 3; i++) {
      now.mockReturnValue(1_000 + i);
      keepComposerDraft(`t${i}`, { segments: [{ text: `words ${i}` }], attachments: [] });
    }
    now.mockRestore();
    expect(kept.size).toBe(KEPT_MAX);
    expect(keptComposerDraft("t0")).toBeUndefined();
    expect(keptComposerDraft(`t${KEPT_MAX + 2}`)).toBeDefined();
    kept.set("composer.kept.v1:bad", "{not json");
    expect(keptComposerDraft("bad")).toBeUndefined();
    expect(takeComposerDraft("bad")).toBeUndefined();
  });

  it("keep nothing where the window has no store", () => {
    vi.stubGlobal("sessionStorage", undefined);
    keepComposerDraft("r4", { segments: [{ text: "words" }], attachments: [] });
    expect(keptComposerDraft("r4")).toBeUndefined();
  });
});
