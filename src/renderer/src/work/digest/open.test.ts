import { describe, expect, it, vi } from "vitest";
import type { TellOpen } from "@shared/work/tell";
import { go, routeOf, type Routes } from "./open";

/** Each place a tell can open, turned into the app's own route. */

const route = (open?: TellOpen) => routeOf({ host: "box", ...(open ? { open } : {}) });
const routes = (): Routes & Record<keyof Routes, ReturnType<typeof vi.fn>> => ({ thread: vi.fn(), view: vi.fn(() => true), file: vi.fn(() => true), place: vi.fn(() => true), scheduling: vi.fn(() => true), outbox: vi.fn(), settings: vi.fn() });

describe("routeOf", () => {
  it("a thread opens the thread", () => {
    expect(route({ thread: "t1" })).toEqual({ to: "thread", sessionId: "t1" });
  });
  it("a view opens the view of its workspace, standing on what `at` names in that view's own field", () => {
    expect(route({ view: "agenda", workspaceId: "ws", at: "ev1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "agenda", event: "ev1" } });
    expect(route({ view: "prep", workspaceId: "ws", at: "ev1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "prep", event: "ev1" } });
    expect(route({ view: "mail", workspaceId: "ws", at: "m1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "mail", mail: "m1" } });
    expect(route({ view: "tasks", workspaceId: "ws", at: "k1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "tasks", task: "k1" } });
    expect(route({ view: "people", workspaceId: "ws", at: "p1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "people", person: "p1" } });
    expect(route({ view: "messages", workspaceId: "ws", at: "c1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "messages", chat: "c1" } });
    // a view that takes no place opens as it is
    expect(route({ view: "docs", workspaceId: "ws", at: "d1" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "docs" } });
    expect(route({ view: "routines", workspaceId: "ws" })).toEqual({ to: "view", view: { workspaceId: "ws", view: "routines" } });
  });
  it("a guest's edit opens the document or sheet it names, in a Files tab of the job", () => {
    expect(route({ view: "docs", workspaceId: "ws", at: "lifeos:docs:d1" })).toEqual({ to: "file", workspaceId: "ws", ref: { at: "lifeos", table: "docs", id: "d1" } });
    expect(route({ view: "docs", workspaceId: "ws", at: "lifeos:sheets:s1" })).toEqual({ to: "file", workspaceId: "ws", ref: { at: "lifeos", table: "sheets", id: "s1" } });
  });
  it("a page above the workspaces opens by its id", () => {
    expect(route({ place: "review", at: "2026-11-16" })).toEqual({ to: "place", id: "review", at: "2026-11-16" });
    expect(route({ place: "today" })).toEqual({ to: "place", id: "today" });
  });
  it("a held item opens the Outbox on that item, by the page's own key, whether or not a thread made it", () => {
    expect(route({ held: { at: "host", id: "h1" } })).toEqual({ to: "outbox", item: "box:host:h1" });
    expect(route({ held: { at: "lifeos", table: "calendarOps", id: "op1" }, thread: "t1" })).toEqual({ to: "outbox", item: "box:lifeos:op1" });
  });
  it("names the held item by the link its row came over: this machine's own host is \"local\" to the window, whatever the host calls itself", () => {
    expect(routeOf({ host: "env_9f2c", environmentId: "local", open: { held: { at: "host", id: "h1" } } })).toEqual({ to: "outbox", item: "local:host:h1" });
  });
  it("a settings section opens Settings there, and a tell with no target opens nothing", () => {
    expect(route({ settings: "connections" })).toEqual({ to: "settings", section: "connections" });
    expect(route()).toEqual({ to: "none" });
  });
});

describe("a meet tell", () => {
  it("opens Scheduling in its job, on the poll it names", () => {
    expect(route({ view: "scheduling", workspaceId: "ws", at: "poll:p1" })).toEqual({ to: "scheduling", workspaceId: "ws", at: "poll:p1" });
  });
  it("opens Scheduling on a page or a booking it names, and on its list for anything else", () => {
    // A page and a booking land on their row too; an `at` meet does not name, and none, the list.
    expect(route({ view: "scheduling", workspaceId: "ws", at: "page:g1" })).toEqual({ to: "scheduling", workspaceId: "ws", at: "page:g1" });
    expect(route({ view: "scheduling", workspaceId: "ws", at: "booking:b1" })).toEqual({ to: "scheduling", workspaceId: "ws", at: "booking:b1" });
    expect(route({ view: "scheduling", workspaceId: "ws", at: "answer:a1" })).toEqual({ to: "scheduling", workspaceId: "ws", at: null });
    expect(route({ view: "scheduling", workspaceId: "ws" })).toEqual({ to: "scheduling", workspaceId: "ws", at: null });
  });
  it("runs the window's Scheduling way in, which says when the job is not listed", () => {
    const r = routes();
    expect(go({ to: "scheduling", workspaceId: "ws", at: "booking:b1" }, r)).toBe(true);
    expect(r.scheduling).toHaveBeenCalledWith("ws", "booking:b1");
    expect(go({ to: "scheduling", workspaceId: "gone", at: null }, { ...r, scheduling: vi.fn(() => false) })).toBe(false);
  });
});

describe("go", () => {
  it("runs the one way in the route names, and says when there was nothing to open", () => {
    const r = routes();
    expect(go({ to: "thread", sessionId: "t1" }, r)).toBe(true);
    expect(go({ to: "view", view: { workspaceId: "ws", view: "agenda" } }, r)).toBe(true);
    expect(go({ to: "outbox", item: "box:host:h1" }, r)).toBe(true);
    expect(go({ to: "settings", section: "work" }, r)).toBe(true);
    expect(go({ to: "place", id: "review", at: "2026-11-16" }, r)).toBe(true);
    expect(go({ to: "none" }, r)).toBe(false);
    expect(r.thread).toHaveBeenCalledWith("t1");
    expect(r.view).toHaveBeenCalledWith({ workspaceId: "ws", view: "agenda" });
    expect(r.outbox).toHaveBeenCalledWith("box:host:h1");
    expect(r.settings).toHaveBeenCalledWith("work");
    expect(r.place).toHaveBeenCalledWith("review", "2026-11-16");
  });
  it("a page this build does not have, or a job this window does not list, opens nothing", () => {
    const r = { ...routes(), place: vi.fn(() => false), view: vi.fn(() => false), file: vi.fn(() => false) };
    expect(go({ to: "place", id: "review" }, r)).toBe(false);
    expect(go({ to: "view", view: { workspaceId: "gone", view: "agenda" } }, r)).toBe(false);
    expect(go({ to: "file", workspaceId: "gone", ref: { at: "lifeos", table: "docs", id: "d1" } }, r)).toBe(false);
  });
});
