// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stampPlaceSwitch } from "./placeSwitchStamp";

const { request } = vi.hoisted(() => ({ request: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./connection", () => ({ registry: { primary: () => ({ request }) } }));

beforeEach(() => {
  request.mockClear();
  vi.useFakeTimers();
  document.body.innerHTML = "<nav></nav><main></main><aside></aside>";
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

async function change(selector: string, text: string): Promise<void> {
  document.querySelector(selector)!.textContent = text;
  await Promise.resolve();
}

describe("place-switch stall stamps", () => {
  it("uses two frames and waits for 500 ms of quiet after the last main or nav change", async () => {
    stampPlaceSwitch("code", "Work job");
    await vi.advanceTimersByTimeAsync(10);
    await change("main", "destination");
    await vi.advanceTimersByTimeAsync(40);
    await change("nav", "current");
    await vi.advanceTimersByTimeAsync(499);
    await change("aside", "outside the place");
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledExactlyOnceWith("stall.report", {
      line: "place-switch from=code to=Work%20job commit=16 first=32 settled=50 recalcs=unknown awaited=unknown",
    });
  });

  it("lets a new switch replace a pending watch and drops a switch with no commit", async () => {
    stampPlaceSwitch("a", "b");
    await change("main", "b");
    await vi.advanceTimersByTimeAsync(50);
    stampPlaceSwitch("b", "c");
    await vi.advanceTimersByTimeAsync(10);
    await change("main", "c");
    await vi.advanceTimersByTimeAsync(500);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![1]).toMatchObject({ line: expect.stringContaining("place-switch from=b to=c") });

    stampPlaceSwitch("c", "d");
    await vi.advanceTimersByTimeAsync(12_000);
    await change("nav", "late");
    await vi.advanceTimersByTimeAsync(550);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
