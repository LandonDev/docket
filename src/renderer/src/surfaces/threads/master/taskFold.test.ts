import { afterEach, describe, expect, it, vi } from "vitest";
import { resetTaskFolds, setTaskFoldChoice, subscribeTaskFolds, taskFoldChoice, taskFoldKey, taskFoldOpen } from "./taskFold";

afterEach(() => resetTaskFolds());

describe("the board's task folds", () => {
  it("are folded until he opens one", () => {
    const key = taskFoldKey("m1", "a");
    expect(taskFoldChoice(key)).toBeUndefined();
    expect(taskFoldOpen(key)).toBe(false);
  });

  it("keep his choice, and clear back to folded", () => {
    const key = taskFoldKey("m1", "a");
    setTaskFoldChoice(key, true);
    expect(taskFoldOpen(key)).toBe(true);
    setTaskFoldChoice(key, undefined);
    expect(taskFoldChoice(key)).toBeUndefined();
    expect(taskFoldOpen(key)).toBe(false);
  });

  it("keep each row apart, and each master's rows apart", () => {
    setTaskFoldChoice(taskFoldKey("m1", "a"), true);
    expect(taskFoldOpen(taskFoldKey("m1", "b"))).toBe(false);
    expect(taskFoldOpen(taskFoldKey("m2", "a"))).toBe(false);
  });

  it("tell a subscriber on a change, and nothing when the choice already reads so", () => {
    const listener = vi.fn();
    const stop = subscribeTaskFolds(listener);
    setTaskFoldChoice(taskFoldKey("m1", "a"), false);
    expect(listener).toHaveBeenCalledTimes(1);
    setTaskFoldChoice(taskFoldKey("m1", "a"), false);
    expect(listener).toHaveBeenCalledTimes(1);
    setTaskFoldChoice(taskFoldKey("m1", "b"), undefined);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    setTaskFoldChoice(taskFoldKey("m1", "a"), undefined);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
