// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { HostLink } from "@shared/hostState";
import { computersRailLabel, computersRailMark, downBox, railComputersView, readComputersView, saveComputersView } from "./computersPlace";

const host = (link: HostLink, o: { own?: boolean; platform?: string; name?: string } = {}) => ({ name: o.name ?? "The box", own: !!o.own, platform: o.platform ?? "linux", link });
const online: HostLink = { is: "online" };
const offline: HostLink = { is: "offline", since: null };

describe("the Computers place's rail row", () => {
  it("is amber while a screen's card needs him or the box is down, the still dot while a screen is driven, else nothing", () => {
    expect(computersRailMark(null, false)).toBeNull();
    expect(computersRailMark("working", false)).toEqual({ state: "working", about: "screens" });
    expect(computersRailMark("waiting", false)).toEqual({ state: "waiting", about: "screens" });
    expect(computersRailMark(null, true)).toEqual({ state: "waiting", about: "box" });
    // a card waiting is the more pressing: it opens Screens
    expect(computersRailMark("waiting", true)).toEqual({ state: "waiting", about: "screens" });
    // the box down outranks a screen merely driven
    expect(computersRailMark("working", true)).toEqual({ state: "waiting", about: "box" });
  });

  it("opens the view its mark is about, else the one he last used", () => {
    expect(railComputersView(null, "screens")).toBe("screens");
    expect(railComputersView(null, "overview")).toBe("overview");
    expect(railComputersView({ state: "working", about: "screens" }, "overview")).toBe("screens");
    expect(railComputersView({ state: "waiting", about: "box" }, "screens")).toBe("overview");
  });

  it("marks the box alone: a Mac asleep or offline is normal and marks nothing", () => {
    expect(downBox([host(online)])).toBeNull();
    expect(downBox([host(offline)])?.name).toBe("The box");
    expect(downBox([host({ is: "trying", first: false, retryAt: null })])).not.toBeNull();
    expect(downBox([host({ is: "asleep" }, { platform: "darwin", name: "Mac mini" }), host(offline, { platform: "win32", name: "Gaming PC" })])).toBeNull();
    // in the box's own /ui the box is this window's own computer: never down from here
    expect(downBox([host(offline, { own: true })])).toBeNull();
  });

  it("says its mark to a screen reader in the box's one state", () => {
    expect(computersRailLabel(null)).toBe("Computers");
    expect(computersRailLabel({ state: "working", about: "screens" })).toBe("Computers, in use");
    expect(computersRailLabel({ state: "waiting", about: "screens" })).toBe("Computers, one needs you");
    expect(computersRailLabel({ state: "waiting", about: "box" }, host(offline))).toBe("Computers, the box is offline");
  });
});

describe("the place's view", () => {
  beforeEach(() => localStorage.clear());

  it("is Overview until he picks one, and keeps his pick", () => {
    expect(readComputersView()).toBe("overview");
    saveComputersView("screens");
    expect(readComputersView()).toBe("screens");
    saveComputersView("sync");
    expect(readComputersView()).toBe("sync");
    saveComputersView("updates");
    expect(readComputersView()).toBe("updates");
    // A view no lane has built reads as Overview.
    localStorage.setItem("docket.computers.view", "fleet");
    expect(readComputersView()).toBe("overview");
  });
});
