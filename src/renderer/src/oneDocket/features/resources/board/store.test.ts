import { afterEach, describe, expect, it, vi } from "vitest";
import type { Route } from "../../../navigation/routes";

const { route } = vi.hoisted(() => ({ route: { now: null as unknown } }));
vi.mock("../place", () => ({ heldPorts: () => ({ getRoute: () => route.now }) }));
const { adoptBoard, atBoardThread, boardLayoutNow, boardNow, closeBoard, openBoard, renameBoard, setBoardLayout } = await import("./store");

const resources = { version: 2, kind: "chats" } as unknown as Route;
const thread = (sessionId: string) => ({ version: 2, kind: "thread", thread: { host: "box", sessionId } }) as Route;
const maker = { sessionId: "s1", title: "Order the chapters", provider: "claude", model: "m" };

afterEach(closeBoard);

describe("a thread's board keeps to its thread", () => {
  it("belongs to the route it opened on until the route reaches its thread, then to the thread's", () => {
    route.now = resources;
    openBoard({ environmentId: "box", id: "b", title: "Plan", thread: maker });
    expect(boardNow()!.owner).toBe(JSON.stringify(resources));
    expect(atBoardThread(boardNow()!, thread("s1"))).toBe(true);
    expect(atBoardThread(boardNow()!, thread("s2"))).toBe(false);
    adoptBoard(JSON.stringify(thread("s1")));
    expect(boardNow()!.owner).toBe(JSON.stringify(thread("s1")));
  });

  it("never keeps his own board to a thread", () => {
    openBoard({ environmentId: "box", id: "b", title: "Mine" });
    expect(atBoardThread(boardNow()!, thread("s1"))).toBe(false);
  });

  it("takes the row's new name and ends naming; a close clears the shell's layout", () => {
    openBoard({ environmentId: "box", id: "b", title: "Untitled board", naming: true });
    renameBoard("other", "No");
    expect(boardNow()!.title).toBe("Untitled board");
    renameBoard("b", "Plan");
    expect(boardNow()).toMatchObject({ title: "Plan", naming: false });
    setBoardLayout("beside");
    expect(boardLayoutNow()).toBe("beside");
    closeBoard();
    expect([boardNow(), boardLayoutNow()]).toEqual([null, null]);
  });
});
