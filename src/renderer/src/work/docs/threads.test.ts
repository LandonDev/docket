/**
 * A document's comment threads as the shared editor reads them (work/docs/threads.ts), and the guests among their
 * authors: who his window looks a face up for, though they left the document long ago (work/guests/faces.ts).
 */
import { describe, expect, it } from "vitest";
import type { DocThreadRow } from "@shared/contract-work-docs";
import type { DocHost } from "./host";
import { docThreads, guestAuthorsOf } from "./threads";

const comment = (authorMemberId: string, deletedAt: number | null = null) => ({ publicId: `c-${authorMemberId}-${deletedAt}`, body: "Hi", authorMemberId, reactions: [], createdAt: 1, updatedAt: 1, deletedAt });
const row = (id: string, comments: ReturnType<typeof comment>[], deletedAt: number | null = null): DocThreadRow => ({ thread: { publicId: id, resolved: false, resolvedAt: null, resolvedByMemberId: null, createdAt: 1, updatedAt: 1, deletedAt }, comments });

const KEN = "guest:L1.ken";
const ANA = "guest:L1.ana";

describe("the guests among a document's comment authors", () => {
  it("are the guest principals who wrote a comment still shown: no owner, no agent, no deleted comment's or thread's author", () => {
    expect(
      guestAuthorsOf([
        row("t1", [comment("owner"), comment(KEN), comment("agent:t9"), comment("guest:L2")]),
        row("t2", [comment(KEN), comment(ANA, 5)]),
        row("t3", [comment("guest:L3.bea")], 7),
      ]),
    ).toEqual([KEN, "guest:L2"]);
    expect(guestAuthorsOf([])).toEqual([]);
  });

  it("are read with the rows and told to whoever listens: a guest who commented and left is there on a fresh open, and a new author after a refresh", async () => {
    let rows = [row("t1", [comment("owner"), comment(KEN)])];
    let asks = 0;
    const host = { threads: async () => (asks++, { rows, names: { owner: "Landon Hale", [KEN]: "Ken Ito" } }) } as unknown as DocHost;
    const threads = docThreads(host, "kdoc1");
    let told = 0;
    const off = threads.subscribe(() => told++);
    // Nothing is known before the editor reads the threads, and listening here reads nothing.
    expect(threads.guestAuthors()).toEqual([]);
    expect(asks).toBe(0);
    threads.adapter.subscribe("kdoc1", () => {});
    await expect.poll(() => threads.guestAuthors()).toEqual([KEN]);
    expect(told).toBeGreaterThan(0);
    // The same authors read again are the same list: a view holding it draws nothing anew.
    const held = threads.guestAuthors();
    threads.refresh();
    await expect.poll(() => asks).toBe(2);
    await new Promise((r) => setTimeout(r, 0));
    expect(threads.guestAuthors()).toBe(held);
    // Ana comments from her page: the host says the threads changed, and she is among the authors.
    rows = [...rows, row("t2", [comment(ANA)])];
    threads.refresh();
    await expect.poll(() => threads.guestAuthors()).toEqual([ANA, KEN]);
    off();
  });
});
