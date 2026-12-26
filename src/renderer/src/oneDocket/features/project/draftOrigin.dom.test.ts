// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

it("keeps his pick over a relaunch, as the draft's words are kept, and when New thread opens that draft again", async () => {
  const { pickHost, pickedHost, openOrigin } = await import("./draftOrigin");
  openOrigin("kept", "job:lab");
  pickHost("kept", "local");
  // A relaunch: the window's own memory and session are gone, what is on disk is not.
  vi.resetModules();
  sessionStorage.clear();
  const after = await import("./draftOrigin");
  expect(after.pinned("kept") ?? null).toBeNull();
  expect(after.pickedHost("kept")).toBe("local");
  after.openOrigin("kept", "job:lab");
  expect(after.pinned("kept")).toBe("job:lab");
  expect(after.pickedHost("kept")).toBe("local");
  // Sent, or filed elsewhere: it goes, in every window.
  after.forgetOrigin("kept");
  expect(pickedHost("kept")).toBeUndefined();
  // The disk holds no more picks than drafts come back.
  for (let i = 0; i < 70; i++) after.pickHost(`many-${i}`, "local");
  expect(after.pickedHost("many-5")).toBeUndefined();
  expect(after.pickedHost("many-69")).toBe("local");
});
