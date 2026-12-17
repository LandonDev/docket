// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { canTakeOver, findComputer, tileKey, viewKey } from "./computers";
import {
  WHOLE_SCREEN,
  clearPick,
  movedStage,
  pickRow,
  pickScreen,
  readStage,
  resetScreens,
  screenAskEdge,
  screenOfRow,
  screenRowKey,
  screenTile,
  screensStore,
  setScreenDriving,
  setScreenSharp,
} from "./screens";

afterEach(() => {
  resetScreens();
  localStorage.clear();
});

const mini = () => screenTile("env_mini", "Mac mini", screensStore.getState());
const kept = () => JSON.parse(localStorage.getItem("docket.computers.stage")!);

describe("the stage's record", () => {
  it("moves the old asked list once: its newest computer is the pick, each Sharper moves, the old key goes", () => {
    localStorage.setItem("docket.computers.screens", JSON.stringify({ env_mini: { at: 1, sharp: true }, env_pro: { at: 2, sharp: false }, env_bad: { sharp: true } }));
    expect(readStage()).toEqual({ pick: "env_pro\nscreen:env_pro", sharp: { env_mini: true } });
    expect(localStorage.getItem("docket.computers.screens")).toBeNull();
    expect(kept()).toEqual({ pick: "env_pro\nscreen:env_pro", sharp: { env_mini: true } });
    // read again, the new key answers and nothing moves twice
    localStorage.setItem("docket.computers.screens", JSON.stringify({ env_air: { at: 9, sharp: false } }));
    expect(readStage().pick).toBe("env_pro\nscreen:env_pro");
  });

  it("reads nothing picked from no record, an empty list or one it cannot read", () => {
    expect(readStage()).toEqual({ pick: null, sharp: {} });
    expect(movedStage({})).toEqual({ pick: null, sharp: {} });
    expect(movedStage(null)).toEqual({ pick: null, sharp: {} });
    localStorage.setItem("docket.computers.screens", "{not json");
    expect(readStage()).toEqual({ pick: null, sharp: {} });
    expect(localStorage.getItem("docket.computers.screens")).toBeNull();
    localStorage.setItem("docket.computers.stage", JSON.stringify({ pick: 4, sharp: { env_mini: "yes", env_pro: true } }));
    expect(readStage()).toEqual({ pick: null, sharp: { env_pro: true } });
  });

  it("names a computer's screen row by its host then its key, and reads the computer back from no other row", () => {
    expect(screenRowKey("env_mini")).toBe("env_mini\nscreen:env_mini");
    expect(screenOfRow("env_mini\nscreen:env_mini")).toBe("env_mini");
    expect(screenOfRow("box\nvm:windows")).toBeNull();
    expect(screenOfRow("env_mini\nscreen:env_pro")).toBeNull();
    expect(screenOfRow("box\nt1")).toBeNull();
    expect(screenOfRow(null)).toBeNull();
  });

  it("remembers one pick, any row's, and Stop watching clears it", () => {
    pickScreen("env_mini");
    expect(kept()).toEqual({ pick: "env_mini\nscreen:env_mini", sharp: {} });
    pickRow("box\nvm:windows");
    expect(screensStore.getState().pick).toBe("box\nvm:windows");
    clearPick();
    expect(kept()).toEqual({ pick: null, sharp: {} });
  });
});

describe("a whole screen's tile", () => {
  it("is named by its computer and keyed by it, picked or not", () => {
    const tile = mini();
    expect([tile.title, tile.where, tile.computer, tile.entry.host]).toEqual(["Mac mini", WHOLE_SCREEN, "screen:env_mini", "env_mini"]);
    // no thread holds it: the full view and the pop-out find it by its own name
    expect(viewKey(tile)).toBe("screen:env_mini");
    expect(tileKey(tile, [tile])).toBe(screenRowKey("env_mini"));
    expect(findComputer([tile], "env_mini", "screen:env_mini", "")).toBe(tile);
    expect(canTakeOver(tile)).toBe(true);
    // its stream is asked on that computer's lane, by the screen's key
    expect(tile.entry).toMatchObject({ host: "env_mini", previewable: true, previewHost: "env_mini", previewKey: "screen:env_mini" });
  });

  it("is asked for at 1,920 at most, 2,560 with Sharper kept per computer whether or not it has the stage, and a thread's window as its place wants", () => {
    pickScreen("env_mini");
    expect(screenAskEdge("screen:env_mini", 3840)).toBe(1920);
    expect(screenAskEdge("screen:env_mini", 1200)).toBe(1200);
    setScreenSharp("env_mini", true);
    expect(screenAskEdge("screen:env_mini", 3840)).toBe(2560);
    expect(mini().screen).toEqual({ sharp: true });
    setScreenSharp("env_pro", true);
    expect(kept()).toEqual({ pick: "env_mini\nscreen:env_mini", sharp: { env_mini: true, env_pro: true } });
    setScreenSharp("env_mini", false);
    expect(screenAskEdge("screen:env_mini", 3840)).toBe(1920);
    expect(screenAskEdge("t1", 3840)).toBe(3840);
  });

  it("says he drives it once his Take over answered, as the row a thread's computer has would, until Hand back", () => {
    setScreenDriving("env_mini", true);
    expect(mini()).toMatchObject({ driving: true, entry: { row: { driver: "owner" } } });
    // who drives is never kept past the window's life
    expect(localStorage.getItem("docket.computers.stage")).toBeNull();
    setScreenDriving("env_mini", false);
    expect(mini().driving).toBe(false);
    expect(mini().entry.row.driver).toBeUndefined();
  });
});
