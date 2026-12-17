// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ launch: "first", restart: vi.fn(async () => true) }));
vi.mock("../lib/native", () => ({ layoutLaunch: () => app.launch, restartApp: app.restart }));
const key = ["docket", "oneDocket", "enabled", "v2"].join(".");

async function openWindow(launch = "first") {
  app.launch = launch;
  vi.resetModules();
  const choice = await import("./choice");
  choice.bootChoice();
  return choice;
}

beforeEach(() => {
  localStorage.clear();
  app.restart.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it("discards a 1.0.524 opt-in without ever reading it", async () => {
  const legacy = ["docket", "oneDocket", "enabled", "v1"].join(".");
  localStorage.setItem(legacy, "true");
  const reads = vi.spyOn(Storage.prototype, "getItem");
  const first = await openWindow();
  expect(first.runningLayout()).toBe(false);
  expect(first.nextLayout()).toBe(false);
  expect(reads).not.toHaveBeenCalledWith(legacy);
  expect(localStorage.getItem(legacy)).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
  expect(first.setNext(true)).toBe(true);
  expect((await openWindow("second")).runningLayout()).toBe(true);
});

it("only accepts a literal true for the new launch preference", async () => {
  for (const raw of ["1", '"true"', "TRUE", "false", "{"]) {
    localStorage.setItem(key, raw);
    expect((await openWindow(raw)).runningLayout()).toBe(false);
  }
});

it("reads the preference only once across toggles, reloads and later windows of one launch", async () => {
  const reads = vi.spyOn(Storage.prototype, "getItem");
  const first = await openWindow();
  expect(first.runningLayout()).toBe(false);
  const changed = vi.fn();
  const unsubscribe = first.subscribeNext(changed);
  expect(first.setNext(true)).toBe(true);
  expect(changed).toHaveBeenCalledOnce();
  const second = await openWindow();
  expect(second.runningLayout()).toBe(false);
  expect(second.nextLayout()).toBe(true);
  expect(reads.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
  expect(second.setNext(false)).toBe(true);
  window.dispatchEvent(new StorageEvent("storage", { key: "docket.layout.launch" }));
  expect(changed).toHaveBeenCalledTimes(2);
  expect(first.nextLayout()).toBe(false);
  unsubscribe();
  expect(first.setNext(true)).toBe(true);
  expect((await openWindow("second")).runningLayout()).toBe(true);
});

it("offers no layout choice without a launch id, even with a previous opt-in", async () => {
  localStorage.setItem(key, "true");
  const choice = await openWindow("");
  expect(choice.layoutAvailable).toBe(false);
  expect(choice.runningLayout()).toBe(false);
  expect(choice.setNext(false)).toBe(false);
  expect(localStorage.getItem(key)).toBe("true");
});

it("recovers on the next launch only, writing false before relaunching", async () => {
  localStorage.setItem(key, "true");
  const choice = await openWindow();
  app.restart.mockImplementationOnce(async () => localStorage.getItem(key) === "false");
  expect(await choice.restartClassic()).toBe(true);
  expect(app.restart).toHaveBeenCalledOnce();
  expect((await openWindow()).runningLayout()).toBe(true);
  expect((await openWindow("again")).runningLayout()).toBe(false);
});

it("starts classic with unreadable storage and never promises an unsaved restart", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("unavailable"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable"); });
  const choice = await openWindow();
  expect(choice.runningLayout()).toBe(false);
  expect(await choice.restartClassic()).toBe(false);
  expect(app.restart).not.toHaveBeenCalled();
});
