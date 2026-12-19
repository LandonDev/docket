// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { closeNotice, forgetNotice, limitClosed, limitShown, resetClosed, updateShown, watchClosed, watchShown } from "./closed";

afterEach(() => {
  localStorage.clear();
  resetClosed();
});

const read = () => JSON.parse(localStorage.getItem("docket.notices.closed.v1") ?? "{}");

it("keeps a close in localStorage, and drops the key with its last notice", () => {
  closeNotice("signIn", "claude");
  closeNotice("update", "available:1.0.9");
  expect(read()).toEqual({ signIn: "claude", update: "available:1.0.9" });
  // A fresh window reads the same marks.
  resetClosed();
  forgetNotice("signIn");
  expect(read()).toEqual({ update: "available:1.0.9" });
  forgetNotice("update");
  expect(localStorage.getItem("docket.notices.closed.v1")).toBeNull();
});

it("reads a spoilt store as nothing closed", () => {
  localStorage.setItem("docket.notices.closed.v1", "[1,");
  closeNotice("signIn", "codex");
  expect(read()).toEqual({ signIn: "codex" });
});

it("tells one update from the next, a failed one from the offer, and gives the passing rows no close", () => {
  const offer = updateShown({ kind: "available", version: "1.0.9", retry: false });
  expect(offer).toBe("available:1.0.9");
  expect(updateShown({ kind: "available", version: "1.0.10", retry: false })).not.toBe(offer);
  expect(updateShown({ kind: "available", version: "1.0.9", retry: true })).not.toBe(offer);
  expect(updateShown({ kind: "downloading", percent: 4 }, "1.0.9")).toBe(updateShown({ kind: "downloading", percent: 80 }, "1.0.9"));
  expect(updateShown({ kind: "ready" }, "1.0.9")).toBe("ready:1.0.9");
  expect(updateShown({ kind: "ready", subject: "A fix" }, "1.0.9")).toBe("ready:A fix");
  expect(updateShown({ kind: "checking" })).toBeNull();
  expect(updateShown({ kind: "updated", version: "1.0.9" })).toBeNull();
});

it("keeps a closed watch sign closed for the same viewers, and shows it for a new one or a taken control", () => {
  const a = { id: "a" };
  const b = { id: "b" };
  const was = watchShown([b, a]);
  expect(watchClosed(undefined, [a])).toBe(false);
  expect(watchClosed(was, [a, b])).toBe(true);
  expect(watchClosed(was, [a])).toBe(true);
  expect(watchClosed(was, [a, { id: "c" }])).toBe(false);
  expect(watchClosed(was, [{ ...a, driving: true }, b])).toBe(false);
  // Closed while one drove: letting go is nothing new.
  expect(watchClosed(watchShown([{ ...a, driving: true }]), [a])).toBe(true);
});

const HOUR = 3_600_000;
const out = (ids: string[], resetsAt = 10 * HOUR) => ({ resetsAt, ids, presses: { resume: [] as string[] } });
const back = (ids: string[]) => ({ resetsAt: null, ids, presses: { resume: ids } });

it("hides a closed limit until its reset however many threads stop, and shows a later limit", () => {
  const was = limitShown(out(["a"]));
  expect(limitClosed(undefined, out(["a"]))).toBe(false);
  expect(limitClosed(was, out(["a"]))).toBe(true);
  expect(limitClosed(was, out(["a", "b", "c"]))).toBe(true);
  // The host's reading of one reset moves by minutes.
  expect(limitClosed(was, out(["a"], 10 * HOUR + 5 * 60_000))).toBe(true);
  expect(limitClosed(was, out(["a"], 15 * HOUR))).toBe(false);
  expect(limitClosed(was, out(["z"]))).toBe(false);
});

it("shows a closed limit when usage is back, and keeps that one closed for good", () => {
  expect(limitClosed(limitShown(out(["a", "b"])), back(["a", "b"]))).toBe(false);
  const was = limitShown(back(["a", "b"]));
  expect(limitClosed(was, back(["a", "b"]))).toBe(true);
  expect(limitClosed(was, back(["b"]))).toBe(true);
  expect(limitClosed(was, back(["b", "later"]))).toBe(false);
  expect(limitClosed(was, out(["a"]))).toBe(false);
});
