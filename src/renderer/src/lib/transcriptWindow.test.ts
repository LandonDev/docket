import { describe, expect, it } from "vitest";
import { LaterPager, MOUNT_STEP, OLDER_WITHIN_SCREENS, OlderPager, type LaterSource, RowLayout, anchorShift, carryWindow, rangeCovers, stepWindow, type OlderSource } from "./transcriptWindow";

const rows = (n: number, estimate = 40, prefix = "r") =>
  Array.from({ length: n }, (_, i) => ({ key: `${prefix}${i}`, estimate }));

describe("RowLayout", () => {
  it("lays rows out from estimates and replaces them with measurements", () => {
    const layout = new RowLayout();
    layout.setRows(rows(5));
    expect(layout.total()).toBe(200);
    expect(layout.offsetOf(3)).toBe(120);
    expect(layout.measure("r1", 100)).toEqual({ index: 1, delta: 60 });
    expect(layout.total()).toBe(260);
    expect(layout.offsetOf(3)).toBe(180);
    expect(layout.offsetOf(1)).toBe(40);
    // A measurement within half a pixel is the one it replaces.
    expect(layout.measure("r1", 100.3)).toBeNull();
    expect(layout.measure("r1", 80)).toEqual({ index: 1, delta: -20 });
    expect(layout.total()).toBe(240);
  });

  it("keeps measured heights by key across a rebuild with rows added above", () => {
    const layout = new RowLayout();
    layout.setRows(rows(3));
    layout.measure("r2", 90);
    layout.setRows([...rows(2, 40, "old"), ...rows(3)]);
    expect(layout.indexOf("r2")).toBe(4);
    expect(layout.sizeOf(4)).toBe(90);
    expect(layout.offsetOf(4)).toBe(2 * 40 + 2 * 40);
    expect(layout.hasMeasured("r2")).toBe(true);
    expect(layout.hasMeasured("old0")).toBe(false);
  });

  it("finds the row at an offset and the window with overscan", () => {
    const layout = new RowLayout();
    layout.setRows(rows(100, 50));
    expect(layout.indexAt(0)).toBe(0);
    expect(layout.indexAt(49)).toBe(0);
    expect(layout.indexAt(50)).toBe(1);
    expect(layout.indexAt(-10)).toBe(0);
    expect(layout.indexAt(1e9)).toBe(99);
    // A 600px viewport at 2000px, one screen of overscan each way: rows
    // from 1400px to 3200px.
    expect(layout.range(2000, 600, 600)).toEqual({ start: 28, end: 65 });
    expect(layout.range(0, 600, 600)).toEqual({ start: 0, end: 25 });
    expect(layout.range(4800, 600, 600)).toEqual({ start: 84, end: 100 });
    expect(new RowLayout().range(0, 600, 600)).toEqual({ start: 0, end: 0 });
  });

  it("anchors the reader's row across a prepend and across measurement above", () => {
    const layout = new RowLayout();
    layout.setRows(rows(50, 40));
    // Reading row 20, 12px into it.
    const anchor = layout.anchorAt(20 * 40 + 12);
    expect(anchor).toEqual({ key: "r20", offset: 12 });
    // 150 older rows land above (their heights are estimates for now).
    layout.setRows([...rows(150, 30, "old"), ...rows(50, 40)]);
    expect(layout.scrollTopFor(anchor!)).toBe(150 * 30 + 20 * 40 + 12);
    // Measuring an older row taller shifts the reader's offset by the growth;
    // measuring a row below them shifts nothing.
    const anchorIndex = layout.indexOf("r20");
    const above = layout.measure("old3", 130)!;
    const below = layout.measure("r40", 200)!;
    expect(anchorShift([above, below], anchorIndex)).toBe(100);
    expect(anchorShift([layout.measure("r20", 60)!], anchorIndex)).toBe(0);
    // A row that is gone has no place to return to.
    expect(layout.scrollTopFor({ key: "nope", offset: 0 })).toBeNull();
  });

  it("walks unchanged rows by identity: a delta into the last row sizes that row alone", () => {
    const layout = new RowLayout();
    const settled = Array.from({ length: 1000 }, (_, i) => ({ key: `r${i}` }));
    let asked: string[] = [];
    const estimate = (row: { key: string }) => {
      asked.push(row.key);
      return 40;
    };
    layout.setRows([...settled, { key: "live" }], estimate);
    expect(asked).toHaveLength(1001);
    layout.measure("r3", 90);
    // A measurement under half a pixel off its estimate is kept, not laid out.
    layout.measure("r5", 40.2);
    asked = [];
    // The live row is a new object at each delta; the settled ones are the same.
    layout.setRows([...settled, { key: "live" }], estimate);
    expect(asked).toEqual(["live"]);
    expect(layout.total()).toBe(1001 * 40 + 50);
    asked = [];
    layout.setRows([...settled, { key: "live" }, { key: "next" }], estimate);
    expect(asked).toEqual(["live", "next"]);
    expect(layout.indexOf("next")).toBe(1001);
    expect(layout.offsetOf(1001)).toBe(1001 * 40 + 50);
  });

  it("rebuilds from the first row that is new: a row swapped in the middle, and a list cut short", () => {
    const layout = new RowLayout();
    const list = Array.from({ length: 6 }, (_, i) => ({ key: `r${i}`, estimate: 40 }));
    layout.setRows(list);
    const swapped = [...list.slice(0, 2), { key: "x", estimate: 100 }, ...list.slice(3)];
    layout.setRows(swapped);
    expect(layout.indexOf("r2")).toBe(-1);
    expect(layout.indexOf("x")).toBe(2);
    expect(layout.indexOf("r5")).toBe(5);
    expect(layout.offsetOf(3)).toBe(180);
    expect(layout.total()).toBe(300);
    layout.setRows(swapped.slice(0, 3));
    expect(layout.length).toBe(3);
    expect(layout.indexOf("r5")).toBe(-1);
    expect(layout.total()).toBe(180);
    // The same key under a new object with another estimate takes the new one.
    layout.setRows([{ key: "r0", estimate: 70 }, ...swapped.slice(1, 3)]);
    expect(layout.total()).toBe(210);
  });

  it("starts from heights an earlier mount measured, and keeps what it measured itself", () => {
    const first = new RowLayout();
    first.setRows(rows(5));
    first.measure("r1", 100);
    first.measure("r3", 64);
    const next = new RowLayout();
    next.setRows(rows(5));
    next.measure("r3", 70);
    next.seed(first.heights());
    expect(next.sizeOf(1)).toBe(100);
    expect(next.sizeOf(3)).toBe(70);
    expect(next.offsetOf(4)).toBe(40 + 100 + 40 + 70);
    expect(next.hasMeasured("r1")).toBe(true);
    // A row that is not in the list yet takes its height when it lands.
    const later = new RowLayout();
    later.seed(first.heights());
    later.setRows(rows(5));
    expect(later.total()).toBe(40 + 100 + 40 + 64 + 40);
    // Measuring the seeded height again changes nothing: no row moves.
    expect(later.measure("r1", 100)).toBeNull();
  });

  it("knows when a mounted range still covers what the viewport needs", () => {
    expect(rangeCovers({ start: 10, end: 40 }, { start: 12, end: 38 })).toBe(true);
    expect(rangeCovers({ start: 10, end: 40 }, { start: 9, end: 38 })).toBe(false);
    expect(rangeCovers({ start: 10, end: 40 }, { start: 12, end: 41 })).toBe(false);
  });
});

describe("a page of older rows landing above the reader", () => {
  it("keeps the reader's row at the same place on screen: the offset moves by the rows added", () => {
    const layout = new RowLayout();
    // The Load earlier row, then the loaded rows.
    layout.setRows([{ key: "more", estimate: 40 }, ...rows(100, 50, "new")]);
    const anchor = layout.anchorAt(1_200)!;
    expect(anchor.key).toBe("new23");
    // Thirty older rows land between the Load earlier row and the reader's.
    layout.setRows([{ key: "more", estimate: 40 }, ...rows(30, 60, "old"), ...rows(100, 50, "new")]);
    expect(layout.scrollTopFor(anchor)).toBe(1_200 + 30 * 60);
    // Measured heights of the old rows move it by what they measured.
    layout.measure("old0", 100);
    expect(layout.scrollTopFor(anchor)).toBe(1_200 + 30 * 60 + 40);
  });
});

describe("carryWindow", () => {
  it("shifts with a page landing above and mounts none of it, even at the tail", () => {
    // Rows 80..100 of 100 mounted; 400 rows land above: the same 20 rows, 400 further down.
    expect(carryWindow({ start: 80, end: 100 }, 100, 500, 80, 480)).toEqual({ start: 480, end: 500 });
    // Up the thread, away from the tail.
    expect(carryWindow({ start: 20, end: 50 }, 100, 500, 20, 420)).toEqual({ start: 420, end: 450 });
  });

  it("grows by the rows appended to a window that reached the tail, and by none below one that did not", () => {
    const tail = { start: 80, end: 100 };
    expect(carryWindow(tail, 100, 103, 80, 80)).toEqual({ start: 80, end: 103 });
    const up = { start: 20, end: 50 };
    expect(carryWindow(up, 100, 103, 20, 20)).toBe(up);
    // A page above and a row at the tail in one change.
    expect(carryWindow(tail, 100, 501, 80, 480)).toEqual({ start: 480, end: 501 });
  });

  it("leaves an empty window empty, whatever lands", () => {
    const empty = { start: 0, end: 0 };
    expect(carryWindow(empty, 0, 3000, -1, -1)).toBe(empty);
  });

  it("follows rows removed above, and never reaches past the list", () => {
    expect(carryWindow({ start: 20, end: 50 }, 100, 90, 20, 10)).toEqual({ start: 10, end: 40 });
    expect(carryWindow({ start: 80, end: 100 }, 100, 90, 80, 80)).toEqual({ start: 80, end: 90 });
  });

  it("keeps its size at the tail when its first row is gone", () => {
    expect(carryWindow({ start: 80, end: 100 }, 100, 500, 80, -1)).toEqual({ start: 480, end: 500 });
    const up = { start: 20, end: 50 };
    expect(carryWindow(up, 100, 500, 20, -1)).toBe(up);
  });
});

describe("stepWindow", () => {
  it("mounts a few rows more at each end, a commit at a time, until the target", () => {
    const target = { start: 10, end: 40 };
    let w = { start: 20, end: 30 };
    const steps: number[] = [];
    for (let i = 0; i < 10 && w !== target; i++) {
      const next = stepWindow(w, target, MOUNT_STEP);
      steps.push(w.start - next.start + (next.end - w.end));
      w = next;
    }
    expect(w).toBe(target);
    expect(Math.max(...steps)).toBeLessThanOrEqual(MOUNT_STEP * 2);
    expect(steps).toEqual([8, 8, 4]);
  });

  it("drops rows the target leaves at once, and answers the target when one step reaches it", () => {
    expect(stepWindow({ start: 0, end: 30 }, { start: 12, end: 44 }, 4)).toEqual({ start: 12, end: 34 });
    const target = { start: 12, end: 33 };
    expect(stepWindow({ start: 12, end: 30 }, target, 4)).toBe(target);
    expect(stepWindow({ start: 0, end: 0 }, { start: 0, end: 9 }, 4)).toEqual({ start: 0, end: 4 });
  });
});

describe("LaterPager", () => {
  const VIEW = 600;
  /** A store with a gap after seq `after`; `loadLater` waits until released. */
  const source = (after: number | null = 500) => {
    const asks: ((moved: boolean) => void)[] = [];
    const s: LaterSource & { after: number | null; asks: typeof asks } = {
      after,
      asks,
      gap: () => (s.after === null ? null : { after: s.after, before: 10_000 }),
      loadLater: () =>
        new Promise<boolean>((resolve) =>
          asks.push((moved) => {
            if (moved && s.after !== null) s.after += 100;
            resolve(s.after !== null);
          }),
        ),
    };
    return s;
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("asks once the gap's row is within two screens below the viewport or on it, not once it is passed", () => {
    const s = source();
    const pager = new LaterPager(s);
    pager.near("t", VIEW * OLDER_WITHIN_SCREENS + 1, VIEW);
    pager.near("t", -VIEW - 1, VIEW);
    expect(s.asks).toHaveLength(0);
    pager.near("t", VIEW * OLDER_WITHIN_SCREENS, VIEW);
    expect(s.asks).toHaveLength(1);
  });

  it("asks once while a run is out; a run that moved nothing asks no more from that place until it moves", async () => {
    const s = source();
    const pager = new LaterPager(s);
    for (let below = 1_000; below >= 0; below -= 50) pager.near("t", below, VIEW);
    expect(s.asks).toHaveLength(1);
    s.asks[0](false);
    await settle();
    for (let i = 0; i < 20; i++) pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(1);
    s.after = 700;
    pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(2);
  });

  it("asks nothing with no gap, or with no viewport", () => {
    const s = source(null);
    new LaterPager(s).near("t", 0, VIEW);
    const hidden = source();
    new LaterPager(hidden).near("t", 0, 0);
    expect(s.asks).toHaveLength(0);
    expect(hidden.asks).toHaveLength(0);
  });
});

describe("OlderPager", () => {
  const VIEW = 600;
  /** A store with older rows from seq `before`; `loadOlder` waits until released. */
  const source = (before: number | null = 500) => {
    const asks: ((moved: boolean) => void)[] = [];
    const s: OlderSource & { before: number | null; asks: typeof asks } = {
      before,
      asks,
      hasOlderHistory: () => s.before !== null,
      olderBefore: () => s.before,
      loadOlder: () =>
        new Promise<boolean>((resolve) =>
          asks.push((moved) => {
            if (moved && s.before !== null) s.before -= 100;
            resolve(s.before !== null);
          }),
        ),
    };
    return s;
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("asks within two screens of the first loaded row, and not further down", () => {
    const s = source();
    const pager = new OlderPager(s);
    pager.near("t", VIEW * OLDER_WITHIN_SCREENS + 1, VIEW);
    expect(s.asks).toHaveLength(0);
    pager.near("t", VIEW * OLDER_WITHIN_SCREENS, VIEW);
    expect(s.asks).toHaveLength(1);
  });

  it("asks once while a run is out, then again when the reader is still near the top", async () => {
    const s = source();
    const pager = new OlderPager(s);
    for (let top = 1_000; top >= 0; top -= 50) pager.near("t", top, VIEW);
    expect(s.asks).toHaveLength(1);
    s.asks[0](true);
    await settle();
    pager.near("t", 100, VIEW);
    expect(s.asks).toHaveLength(2);
  });

  it("a run that moved nothing asks no more from that place until it moves", async () => {
    const s = source();
    const pager = new OlderPager(s);
    pager.near("t", 0, VIEW);
    s.asks[0](false);
    await settle();
    for (let i = 0; i < 20; i++) pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(1);
    // A press of Load earlier brought a page: the place moved, the pager asks again.
    s.before = 400;
    pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(2);
    // clearStuck unlatches the same place (e.g. after the host's link reconnects).
    s.asks[1](false);
    await settle();
    pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(2);
    pager.clearStuck("other");
    pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(2);
    pager.clearStuck("t");
    pager.near("t", 0, VIEW);
    expect(s.asks).toHaveLength(3);
  });

  it("asks nothing with no older rows, or with no viewport", () => {
    const s = source(null);
    const pager = new OlderPager(s);
    pager.near("t", 0, VIEW);
    const hidden = source();
    new OlderPager(hidden).near("t", 0, 0);
    expect(s.asks).toHaveLength(0);
    expect(hidden.asks).toHaveLength(0);
  });
});
