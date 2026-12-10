import { describe, expect, it, vi } from "vitest";
import { chunkOf, installPreloadReload } from "./preloadReload";

function fakeWindow() {
  const target = new EventTarget();
  const items = new Map<string, string>();
  const store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) } as Storage;
  const reload = vi.fn();
  const win = Object.assign(target, { location: { reload } }) as unknown as Window;
  installPreloadReload(win, store);
  const fail = (url: string) => {
    const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), {
      payload: new Error(`Failed to fetch dynamically imported module: ${url}`),
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { fail, reload };
}

describe("installPreloadReload", () => {
  it("reloads once per chunk, then lets the error through", () => {
    const { fail, reload } = fakeWindow();
    expect(fail("tempcode-app://app/assets/Settings-a1.js")).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fail("tempcode-app://app/assets/Settings-a1.js")).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fail("tempcode-app://app/assets/Files-b2.js")).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("names a chunk by its file", () => {
    expect(chunkOf(new Error("Unable to preload CSS for /assets/index-9f.css"))).toBe("/assets/index-9f.css");
    expect(chunkOf("something else")).toBe("something else");
  });
});
