// @vitest-environment jsdom
/**
 * The media list's rows (docs/DESIGN.md "Images and video", "Grounded text"): a person's name on its own line over
 * the comment's words, so every comment's words start on the column's edge; a chapter and an agent's note are one line.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FrameTable, MediaNote } from "@shared/contract-work-media";
import { Notes } from "./Notes";

const TABLE: FrameTable = { kind: "cfr", start: 0, rate: { num: 30, den: 1 }, count: 9000 };
const note = (id: string, by: string, body: string, kind: MediaNote["kind"] = "comment"): MediaNote => ({
  id,
  itemId: "i1",
  kind,
  anchor: { versionId: "v1", frame: 210 },
  body,
  by,
  state: "kept",
  resolved: false,
  createdAt: 0,
  updatedAt: 0,
});

afterEach(cleanup);

describe("a media comment's author", () => {
  /** Round 2 R1-O4: "J Jess Park The cold open runs long" ran the name into the words, so each started at its own x. */
  it("stands on a line of its own over the words, in the one column; an agent's note and a chapter have none", () => {
    const notes = [note("a", "person:Jess Park", "The cold open runs long"), note("b", "agent:t1", "Trim the intro"), note("c", "owner", "Act two", "chapter")];
    const { container } = render(<Notes notes={notes} table={TABLE} current={null} playing={null} onPick={() => undefined} />);
    const row = (id: string): HTMLElement => container.querySelector<HTMLElement>(`[data-note="${id}"]`)!;
    const author = row("a").querySelector<HTMLElement>("[data-note-author]")!;
    const body = row("a").querySelector<HTMLElement>("[data-note-body]")!;
    expect(author.textContent).toBe("Jess Park");
    expect(body.textContent).toBe("The cold open runs long");
    // Both block lines in one cell: the words start under the name, not after it.
    expect(author.parentElement).toBe(body.parentElement);
    expect(author.className.split(" ")).toEqual(expect.arrayContaining(["block", "font-medium", "text-muted-foreground"]));
    expect(body.className.split(" ")).toContain("block");
    expect(row("b").querySelector("[data-note-author]")).toBeNull();
    expect(row("c").querySelector("[data-note-author]")).toBeNull();
  });
});
