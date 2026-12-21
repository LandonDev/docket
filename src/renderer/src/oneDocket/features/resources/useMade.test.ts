/**
 * A list's first page read again while he looks (useMade.ts `withHead`): the pages he loaded with More stay under
 * him, the newer rows come first, and the next page still follows the last row held.
 */
import { describe, expect, it } from "vitest";
import type { MadeList, MadeRow } from "@shared/contract-resources-made";
import { withHead } from "./useMade";

const row = (id: string, changedAt: number, title = id): MadeRow => ({ id, changedAt, madeAt: changedAt, title }) as MadeRow;
const list = (rows: MadeRow[], next?: string): MadeList => ({ rows, counts: { board: rows.length }, ...(next ? { next } : {}) });
/** A page of two rows, so the cases stay small. */
const PAGE = 2;

describe("a list's head read again", () => {
  it("is the list while one whole page is held: a new row comes in, a trashed one goes", () => {
    const held = list([row("b", 20), row("a", 10)]);
    const head = list([row("c", 30), row("b", 20)]);
    expect(withHead(held, head, PAGE)).toBe(head);
    // Grown past a page: the head's own cursor comes with it.
    const grown = list([row("c", 30), row("b", 20)], "20|b");
    expect(withHead(held, grown, PAGE).next).toBe("20|b");
    // One trashed: the shorter head is the list.
    expect(withHead(held, list([row("b", 20)]), PAGE).rows.map((r) => r.id)).toEqual(["b"]);
  });

  it("keeps the pages he loaded: the head's rows first, the rest in place, the held cursor standing", () => {
    const held = list([row("d", 40), row("c", 30), row("b", 20), row("a", 10)], "10|a");
    const head = list([row("e", 50), row("d", 40)], "40|d");
    const merged = withHead(held, head, PAGE);
    expect(merged.rows.map((r) => r.id)).toEqual(["e", "d", "c", "b", "a"]);
    // The next page still follows the last row held, not the head's last.
    expect(merged.next).toBe("10|a");
    expect(merged.counts).toBe(head.counts);
  });

  it("keeps every page once he has paged to the end, and makes up no cursor", () => {
    // Three pages loaded, the last one whole: no page left.
    const held = list([row("e", 50), row("d", 40), row("c", 30), row("b", 20), row("a", 10)]);
    const head = list([row("f", 60), row("e", 50)], "50|e");
    const merged = withHead(held, head, PAGE);
    expect(merged.rows.map((r) => r.id)).toEqual(["f", "e", "d", "c", "b", "a"]);
    expect(merged.next).toBeUndefined();
  });

  it("keeps one held page with a page left, so a More that is out drops and repeats nothing", () => {
    // One page of two held, More pressed; a new row lands and pushes "a" off the head's page.
    const held = list([row("b", 20), row("a", 10)], "10|a");
    const head = list([row("c", 30), row("b", 20)], "20|b");
    const merged = withHead(held, head, PAGE);
    expect(merged.rows.map((r) => r.id)).toEqual(["c", "b", "a"]);
    // More's page follows "a", as it was asked: nothing between is lost.
    expect(merged.next).toBe("10|a");
  });

  it("takes a row's newer copy from the head and drops its older one, wherever that stood", () => {
    const held = list([row("d", 40), row("c", 30), row("b", 20, "Old name"), row("a", 10)], "10|a");
    const head = list([row("b", 60, "New name"), row("d", 40)]);
    const merged = withHead(held, head, PAGE);
    expect(merged.rows.map((r) => [r.id, r.title])).toEqual([["b", "New name"], ["d", "d"], ["c", "c"], ["a", "a"]]);
  });
});
