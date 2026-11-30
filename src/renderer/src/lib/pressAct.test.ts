import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { actsOnPress, pressAct } from "./pressAct";

const down = (o: Partial<PointerEvent> = {}) => ({ button: 0, pointerType: "mouse", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o }) as never;
const click = (detail = 1) => ({ detail }) as never;

describe("a row that acts on the way down", () => {
  it("acts on a primary mouse press and ignores the click of the same gesture", () => {
    const act = vi.fn();
    const gesture = { taken: false };
    const row = pressAct(act, gesture);
    row.onPointerDown(down());
    expect(act).toHaveBeenCalledTimes(1);
    // The press re-renders the row: a fresh pair on the same gesture still knows its twin.
    pressAct(act, gesture).onClick(click());
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("leaves a context click, a Control-click, a modifier click, a middle click and a touch to the release", () => {
    for (const event of [down({ button: 2 }), down({ ctrlKey: true }), down({ metaKey: true }), down({ shiftKey: true }), down({ altKey: true }), down({ button: 1 }), down({ pointerType: "touch" }), down({ pointerType: "pen" })]) {
      expect(actsOnPress(event)).toBe(false);
      const act = vi.fn();
      const row = pressAct(act);
      row.onPointerDown(event);
      expect(act).not.toHaveBeenCalled();
      row.onClick(click());
      expect(act).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps focus where the act put it: the mousedown after a taken press does nothing by default", () => {
    const gesture = { taken: false };
    const row = pressAct(vi.fn(), gesture);
    const mousedown = () => ({ preventDefault: vi.fn() }) as never as { preventDefault: ReturnType<typeof vi.fn> };
    const plain = mousedown();
    row.onMouseDown(plain as never);
    expect(plain.preventDefault).not.toHaveBeenCalled();
    row.onPointerDown(down());
    const after = mousedown();
    row.onMouseDown(after as never);
    expect(after.preventDefault).toHaveBeenCalled();
  });

  it("acts on the keyboard's click always, even right after a press", () => {
    const act = vi.fn();
    const row = pressAct(act);
    row.onPointerDown(down());
    row.onClick(click(0));
    expect(act).toHaveBeenCalledTimes(2);
  });

  it("acts on the next press when the last one slid off and never clicked", () => {
    const act = vi.fn();
    const row = pressAct(act);
    row.onPointerDown(down());
    row.onPointerDown(down());
    expect(act).toHaveBeenCalledTimes(2);
  });

  it("is on the rows no drag, rename or drop starts from, and off the workspace rows, threads and tabs", () => {
    const rail = readFileSync(join(__dirname, "../chrome/ProjectRail.tsx"), "utf8");
    expect(rail.match(/actOnPress/g)).toHaveLength(3);
    expect(readFileSync(join(__dirname, "../work/shell/WorkColumn.tsx"), "utf8")).toContain("actOnPress");
    // The workspace rows keep the release: their press warms the place instead.
    expect(rail).toContain("m.pressPlace(item.path)");
    for (const file of ["../chrome/WorkspaceSessions.tsx", "../chrome/TabStrip.tsx"]) {
      try {
        expect(readFileSync(join(__dirname, file), "utf8")).not.toContain("actOnPress");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  });
});
