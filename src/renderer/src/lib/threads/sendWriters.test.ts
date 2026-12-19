import { afterEach, describe, expect, it, vi } from "vitest";
import { sendWriters } from "./sendWriters";

afterEach(() => {
  sendWriters.reset();
  sendWriters.onWanted(null);
});

describe("the writers of what waits on him", () => {
  it("tells its readers when the list changes, and stays quiet when the same list is set again", () => {
    const heard = vi.fn();
    const off = sendWriters.subscribe(heard);
    sendWriters.set(["chat"]);
    expect(sendWriters.get()).toEqual(["chat"]);
    expect(heard).toHaveBeenCalledTimes(1);
    sendWriters.set(["chat"]);
    expect(heard).toHaveBeenCalledTimes(1);
    sendWriters.set(["chat", "kid"]);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    sendWriters.set([]);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("asks the store for its lists when the first reader comes, and counts as watched until the last one leaves", () => {
    const wanted = vi.fn();
    sendWriters.onWanted(wanted);
    expect(sendWriters.watched()).toBe(false);
    const one = sendWriters.subscribe(() => undefined);
    const two = sendWriters.subscribe(() => undefined);
    expect(wanted).toHaveBeenCalledTimes(1);
    one();
    expect(sendWriters.watched()).toBe(true);
    two();
    expect(sendWriters.watched()).toBe(false);
    sendWriters.subscribe(() => undefined)();
    expect(wanted).toHaveBeenCalledTimes(2);
  });
});
