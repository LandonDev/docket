// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { canTakeOver, findComputer, tileKey, viewKey } from "./computers";
import { WHOLE_SCREEN, hideScreen, resetScreens, screenAskEdge, screenTiles, screensStore, setScreenDriving, setScreenSharp, showScreen } from "./screens";

afterEach(() => {
  resetScreens();
  localStorage.clear();
});

const tiles = () => screenTiles(screensStore.getState(), (env) => (env === "env_mini" ? "Mac mini" : "MacBook Pro"));

describe("the screens he asked to see", () => {
  it("are a tile each, newest first, named by its computer and keyed by it, kept across a reload", () => {
    showScreen("env_mini", 1);
    showScreen("env_pro", 2);
    expect(tiles().map((t) => [t.title, t.where, t.computer, t.entry.host])).toEqual([
      ["MacBook Pro", WHOLE_SCREEN, "screen:env_pro", "env_pro"],
      ["Mac mini", WHOLE_SCREEN, "screen:env_mini", "env_mini"],
    ]);
    const mini = tiles()[1]!;
    // no thread holds it: the full view and the pop-out find it by its own name
    expect(viewKey(mini)).toBe("screen:env_mini");
    expect(tileKey(mini, tiles())).toBe("env_mini\nscreen:env_mini");
    const all = tiles();
    expect(findComputer(all, "env_mini", "screen:env_mini", "")).toBe(all[1]);
    expect(canTakeOver(mini)).toBe(true);
    expect(JSON.parse(localStorage.getItem("docket.computers.screens")!)).toEqual({ env_mini: { at: 1, sharp: false }, env_pro: { at: 2, sharp: false } });
    hideScreen("env_pro");
    expect(tiles().map((t) => t.title)).toEqual(["Mac mini"]);
  });

  it("is asked for at 1,920 at most, 2,560 with Sharper, and a thread's window as its place wants", () => {
    showScreen("env_mini", 1);
    expect(screenAskEdge("screen:env_mini", 3840)).toBe(1920);
    expect(screenAskEdge("screen:env_mini", 1200)).toBe(1200);
    setScreenSharp("env_mini", true);
    expect(screenAskEdge("screen:env_mini", 3840)).toBe(2560);
    expect(tiles()[0]!.screen).toEqual({ sharp: true });
    expect(screenAskEdge("t1", 3840)).toBe(3840);
  });

  it("says he drives it once his Take over answered, as the row a thread's computer has would, until Hand back or Close", () => {
    showScreen("env_mini", 1);
    setScreenDriving("env_mini", true);
    expect(tiles()[0]).toMatchObject({ driving: true, entry: { row: { driver: "owner" } } });
    hideScreen("env_mini");
    showScreen("env_mini", 2);
    expect(tiles()[0]!.driving).toBe(false);
    expect(tiles()[0]!.entry.row.driver).toBeUndefined();
  });
});
