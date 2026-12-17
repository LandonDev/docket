// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { readStars } from "./legacy";

const key = "docket.workspaceLayout.v1";
const favorites = { mail: { value: false, at: 10 }, files: { value: true, at: 11 } };
const workspaceLayout = { workspaces: { "job:a": { favorites, hidden: { value: true, at: 12 } } } };

afterEach(() => { localStorage.clear(); vi.resetModules(); });

it("drops follower copies and malformed caches", () => {
  for (const raw of ["{", "null", JSON.stringify({ workspaceLayout, follow: true })]) {
    localStorage.setItem(key, raw);
    expect(readStars()).toBeUndefined();
  }
});

it("passes the original star clocks to a writable local host once and removes the cache", async () => {
  vi.resetModules();
  localStorage.setItem(key, JSON.stringify({ workspaceLayout, follow: false }));
  const { carryStars } = await import("./legacy");
  await import("../layout");
  expect(localStorage.getItem(key)).toBeNull();
  const request = vi.fn(async () => ({ follow: false }));
  const link = { connected: true, environmentId: "local", onOpen: () => () => {}, request };
  carryStars({ ...link, environmentId: "box" } as never);
  expect(request).not.toHaveBeenCalled();
  carryStars(link as never);
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith("workspaceLayout.set",
    { workspaceLayout: { workspaces: { "job:a": { favorites } } } }));
  carryStars(link as never);
  expect(request).toHaveBeenCalledTimes(2);
});
