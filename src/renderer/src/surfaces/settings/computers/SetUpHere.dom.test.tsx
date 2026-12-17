// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComputerRow } from "@server/shared/contract-devices";

/** Set up from this Mac: what a set-up computer holds, Stop… and Remove… asking first, Start at once. */

const confirms: { title: string; body?: string }[] = [];
let answer = true;
vi.mock("../../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string; body?: string }) => {
    confirms.push(request);
    return answer;
  },
}));

const { SetUpView } = await import("./SetUpHere");

const row = (over: Partial<ComputerRow> = {}): ComputerRow => ({
  envId: "env_pc",
  name: "PURDUE-LT",
  state: "active",
  holds: [{ service: "claude", account: "a" }],
  syncedAt: 1_000,
  paused: false,
  waitingForContact: false,
  lastError: null,
  ...over,
});
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

afterEach(() => {
  cleanup();
  confirms.length = 0;
  answer = true;
});

describe("Set up from this Mac", () => {
  it("says what it holds and asks before Stop and Remove", async () => {
    const acts: string[] = [];
    render(<SetUpView row={row()} onAct={async (action) => void acts.push(action)} now={61_000} />);
    expect(screen.getByText("Set up from this Mac")).toBeTruthy();
    expect(document.querySelector("[data-setting='pc.setup']")?.textContent).toContain("synced 1m ago");
    // One act a row: Remove… has its own, last.
    expect(document.querySelector("[data-setting='pc.setup']")?.textContent).not.toContain("Remove…");
    expect(document.querySelector("[data-setting='pc.setupRemove']")?.textContent).toContain("Remove…");
    fireEvent.click(screen.getByText("Stop…"));
    await flush();
    expect(confirms[0]).toEqual(expect.objectContaining({ title: "Stop PURDUE-LT?", body: "It is signed out of every account it was given until you start it again." }));
    answer = false;
    fireEvent.click(screen.getByText("Remove…"));
    await flush();
    expect(confirms[1]).toEqual(expect.objectContaining({ title: "Remove PURDUE-LT?" }));
    expect(acts).toEqual(["stop"]);
  });

  it("starts a stopped computer at once, and offers nothing while a removal waits for it", async () => {
    const acts: string[] = [];
    render(<SetUpView row={row({ state: "stopped" })} onAct={async (action) => void acts.push(action)} />);
    fireEvent.click(screen.getByText("Start"));
    await flush();
    expect(confirms).toEqual([]);
    expect(acts).toEqual(["start"]);
    cleanup();
    render(<SetUpView row={row({ waitingForContact: true })} onAct={async () => {}} />);
    expect(screen.queryByText("Remove…")).toBeNull();
    expect(screen.getByText("Waiting for PURDUE-LT to be in touch")).toBeTruthy();
    expect(document.querySelector("[data-setting='pc.setupWrote']")).toBeNull();
  });

  it("names what a computer being removed last wrote that stays, while it leaves (D1b)", () => {
    const { container } = render(<SetUpView row={row({ waitingForContact: true, state: "removing", wrote: ["skill deploy-notes", "harness file .claude/settings.json"] })} onAct={async () => {}} />);
    expect(container.querySelector("[data-setting='pc.setupWrote']")?.textContent).toBe("What it last wroteskill deploy-notes, harness file .claude/settings.json");
  });
});

describe("its kind and the giver's fence", () => {
  it("says the kind once, with Change…; Save sets the one he picked", async () => {
    const kinds: unknown[] = [];
    render(<SetUpView row={row()} onAct={async () => {}} onKind={async (kind) => void kinds.push(kind)} />);
    expect(document.querySelector("[data-setting='pc.setupKind']")?.textContent).toContain("Given");
    // A given computer has no fence row: it may start nothing here.
    expect(document.querySelector("[data-setting='pc.setupOpen']")).toBeNull();
    expect(document.querySelector("[data-setting='pc.setupWatch']")).toBeNull();
    fireEvent.click(screen.getByText("Change…"));
    await flush();
    fireEvent.click(screen.getByText("One of my own computers"));
    fireEvent.click(screen.getByText("Save"));
    await flush();
    expect(kinds).toEqual([{ kind: "own" }]);
  });

  it("an own computer gets the fence's switch, off until he turns it on", async () => {
    const opens: boolean[] = [];
    render(<SetUpView row={row({ kind: "own" })} onAct={async () => {}} onOpen={async (on) => void opens.push(on)} />);
    expect(document.querySelector("[data-setting='pc.setupKind']")?.textContent).toContain("Yours alone");
    const fence = screen.getByRole("switch", { name: "Starts threads on this Mac" });
    expect(fence.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(fence);
    await flush();
    expect(opens).toEqual([true]);
  });

  it("an own computer gets the watch switch under the fence's, off until he turns it on", async () => {
    const watches: boolean[] = [];
    render(<SetUpView row={row({ kind: "own" })} onAct={async () => {}} onWatch={async (on) => void watches.push(on)} />);
    const rows = [...document.querySelectorAll("[data-setting]")].map((el) => el.getAttribute("data-setting"));
    expect(rows.indexOf("pc.setupWatch")).toBe(rows.indexOf("pc.setupOpen") + 1);
    const watch = screen.getByRole("switch", { name: "Watches this Mac's screen" });
    expect(watch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(watch);
    await flush();
    expect(watches).toEqual([true]);
    cleanup();
    render(<SetUpView row={row({ kind: "own", watch: true })} onAct={async () => {}} />);
    expect(screen.getByRole("switch", { name: "Watches this Mac's screen" }).getAttribute("aria-checked")).toBe("true");
  });
});
