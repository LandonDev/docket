// @vitest-environment jsdom
/** A thread learns in the main bundle whether its tree holds a send that waits on him, so the strip loads Work's
 *  head for that thread alone. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setOutboxWriters, workSwitch } from "../workSwitch";
import { useHoldsSend } from "./agents";

afterEach(() => workSwitch.reset());

describe("useHoldsSend", () => {
  it("is false with the Outbox full of other threads' sends, and true once this thread wrote one", () => {
    setOutboxWriters([
      { environmentId: "box", sessionId: "other" },
      { environmentId: "mac", sessionId: "chat" },
    ]);
    const hook = renderHook(() => useHoldsSend("chat", "box"));
    expect(hook.result.current).toBe(false);
    act(() => setOutboxWriters([{ environmentId: "box", sessionId: "other" }, { environmentId: "box", sessionId: "chat" }]));
    expect(hook.result.current).toBe(true);
    act(() => setOutboxWriters([]));
    expect(hook.result.current).toBe(false);
  });

  it("asks nothing for no thread", () => {
    setOutboxWriters([{ environmentId: "box", sessionId: "chat" }]);
    expect(renderHook(() => useHoldsSend(null, "box")).result.current).toBe(false);
  });
});
