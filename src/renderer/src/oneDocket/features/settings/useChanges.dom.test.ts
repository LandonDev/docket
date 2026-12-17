// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAction } from "./useChanges";

afterEach(cleanup);

it("blocks duplicate presses until a successful action releases the lock", async () => {
  const { result } = renderHook(useAction);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const next = vi.fn(async () => {});
  let first!: Promise<void>;
  act(() => {
    first = result.current.run(() => pending);
    void result.current.run(next);
  });
  expect(result.current.busy).toBe(true);
  expect(next).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await first;
  });
  expect(result.current.busy).toBe(false);
  await act(() => result.current.run(next));
  expect(next).toHaveBeenCalledOnce();
});

it.each([
  { cause: "a synchronous throw", fail: () => { throw Error("refused: name already taken"); }, message: "Name already taken" },
  { cause: "a rejection", fail: () => Promise.reject(Error("timeout")), message: "Its host did not answer. Try again." },
  { cause: "an empty error", fail: () => Promise.reject(null), message: "Check the connection and try again." },
])("releases the lock after $cause and clears the error on retry", async ({ fail, message }) => {
  const { result } = renderHook(useAction);
  await act(() => result.current.run(fail));
  expect(result.current.busy).toBe(false);
  expect(result.current.error).toBe(message);
  const retry = vi.fn(async () => {});
  await act(() => result.current.run(retry));
  expect(retry).toHaveBeenCalledOnce();
  expect(result.current.error).toBe("");
});

it("keeps a closing dialog locked after cleanup until it is cleared", async () => {
  const { result } = renderHook(useAction);
  const next = vi.fn(async () => {});
  await act(() => result.current.run(async () => result.current.finish()));
  expect(result.current.busy).toBe(false);
  await act(() => result.current.run(next));
  expect(next).not.toHaveBeenCalled();
  act(() => result.current.clear());
  await act(() => result.current.run(next));
  expect(next).toHaveBeenCalledOnce();
});
