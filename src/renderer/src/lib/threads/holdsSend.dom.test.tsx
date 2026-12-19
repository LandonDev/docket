// @vitest-environment jsdom
/** A thread learns in the main bundle whether its tree holds a send that waits on him, so the strip loads Work's
 *  head for that thread alone. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useHoldsSend } from "./agents";
import { sendWriters } from "./sendWriters";

afterEach(() => sendWriters.reset());

describe("useHoldsSend", () => {
  it("is false with the Outbox full of other threads' sends, and true once this thread wrote one", () => {
    sendWriters.set(["other"]);
    const hook = renderHook(() => useHoldsSend("chat"));
    expect(hook.result.current).toBe(false);
    act(() => sendWriters.set(["other", "chat"]));
    expect(hook.result.current).toBe(true);
    act(() => sendWriters.set([]));
    expect(hook.result.current).toBe(false);
  });

  it("asks nothing for no thread, and does not count as a reader of the Outbox", () => {
    sendWriters.set(["chat"]);
    expect(renderHook(() => useHoldsSend(null)).result.current).toBe(false);
    expect(sendWriters.watched()).toBe(false);
  });

  it("counts as a reader of the Outbox while a thread is on screen", () => {
    const hook = renderHook(() => useHoldsSend("chat"));
    expect(sendWriters.watched()).toBe(true);
    hook.unmount();
    expect(sendWriters.watched()).toBe(false);
  });
});
