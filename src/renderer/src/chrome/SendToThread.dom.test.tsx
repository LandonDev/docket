// @vitest-environment jsdom
/**
 * Send to thread… and Report to Docket: one frame, two steps on one field. The list picks a thread; the same field
 * then takes his line and Enter sends; a report opens on the line with the master Settings names, and the first
 * report picks and keeps that master before anything goes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SessionMeta } from "../lib/tcserver/types";

const meta = (id: string, isMaster: boolean): SessionMeta => ({ id, title: id, isMaster, environmentId: "local", parentId: null, projectId: null, workspaceId: null, archived: false, updatedAt: 1, threadType: "chat" }) as SessionMeta;
const MASTERS = [meta("Core", true), meta("Work workspaces", true)];
const THREADS = [meta("R files", false)];
const h = vi.hoisted(() => ({ target: null as unknown, saved: [] as string[], sent: [] as unknown[][], failSave: false, left: [] as string[], metas: [] as unknown[] }));

vi.mock("../lib/tcserver/store", () => ({ useSessionMetas: () => h.metas }));
vi.mock("../lib/tcserver/workspaces", () => ({ useWorkspaceCatalog: () => ({ workspaces: [], projects: [] }) }));
vi.mock("../lib/forward", () => ({
  forwardOrder: () => ["x"],
  forwardRows: (_order: string[], _source: string, query: string, mastersOnly: boolean) => {
    const keep = (m: SessionMeta) => m.title.toLowerCase().includes(query.toLowerCase());
    return { masters: MASTERS.filter(keep), threads: mastersOnly ? [] : THREADS.filter(keep) };
  },
  threadPlace: () => null,
  reportTarget: () => h.target,
  saveReportTarget: async (m: SessionMeta) => {
    if (h.failSave) throw new Error("not connected");
    h.saved.push(m.id);
  },
  forwardTold: async (...args: unknown[]) => void h.sent.push(args),
  filesLeftFor: async () => h.left,
}));

import { SendToThread } from "./SendToThread";

const SOURCE = { sessionId: "s1", seq: 7, text: "The reply.\nSecond line.", wrote: "thread" as const };
const input = () => document.querySelector<HTMLInputElement>("[data-slot=input]")!;

beforeEach(() => {
  // jsdom lays nothing out: the highlight's scroll into view is a no-op here.
  Element.prototype.scrollIntoView = () => {};
  h.target = null;
  h.saved.length = 0;
  h.sent.length = 0;
  h.failSave = false;
  h.left = [];
  h.metas = [];
});
afterEach(cleanup);

describe("Send to thread…", () => {
  it("lists the masters first under their heading, then the threads; the arrows move, Enter picks, and the same field takes his line", async () => {
    const onClose = vi.fn();
    await act(async () => void render(<SendToThread ask={{ kind: "send", source: SOURCE }} onClose={onClose} />));
    expect(input().getAttribute("aria-label")).toBe("Send to thread");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Core", "Work workspaces", "R files"]);
    expect([...document.querySelectorAll("[data-picker-group]")].map((el) => el.textContent)).toEqual(["Masters", "Threads"]);
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");
    const el = input();
    fireEvent.keyDown(el, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    await act(async () => fireEvent.keyDown(el, { key: "Enter" }));
    // Step 2, in the same field: who it goes to before his words, the message under the rule, no list.
    expect(input()).toBe(el);
    expect(document.querySelector("[data-picker-leading]")?.textContent).toBe("To Work workspaces");
    expect(input().placeholder).toBe("Add a line");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(document.querySelector("[data-send-quote]")?.textContent).toBe("The reply.\nSecond line.");
    fireEvent.change(input(), { target: { value: "Is this right?" } });
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(h.sent).toEqual([["Work workspaces", SOURCE, "Is this right?", false]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("his words narrow the list; ⌫ in the empty line goes back to it; Enter with no line sends the message alone", async () => {
    const onClose = vi.fn();
    await act(async () => void render(<SendToThread ask={{ kind: "send", source: SOURCE }} onClose={onClose} />));
    fireEvent.change(input(), { target: { value: "zebra" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(document.querySelector("[data-picker-note]")?.textContent).toBe("No thread matches");
    fireEvent.change(input(), { target: { value: "core" } });
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "Core" })));
    expect(document.querySelector("[data-picker-leading]")?.textContent).toBe("To Core");
    await act(async () => fireEvent.keyDown(input(), { key: "Backspace" }));
    expect(document.querySelector("[data-picker-leading]")).toBeNull();
    // His search is as he left it.
    expect(input().value).toBe("core");
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));
    expect(h.sent).toEqual([["Core", SOURCE, "", false]]);
  });

  it("a held Enter that picked the thread sends nothing; the field is named for what it takes, the thread its description", async () => {
    await act(async () => void render(<SendToThread ask={{ kind: "send", source: SOURCE }} onClose={vi.fn()} />));
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    await act(async () => fireEvent.keyDown(input(), { key: "Enter", repeat: true }));
    expect(h.sent).toEqual([]);
    expect(input().getAttribute("aria-label")).toBe("Add a line");
    expect(document.getElementById(input().getAttribute("aria-describedby")!)?.textContent).toBe("To Core");
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(h.sent).toHaveLength(1);
  });

  it("a word still being composed keeps Enter", async () => {
    await act(async () => void render(<SendToThread ask={{ kind: "send", source: SOURCE }} onClose={vi.fn()} />));
    await act(async () => fireEvent.keyDown(input(), { key: "Enter", isComposing: true }));
    expect(document.querySelector("[data-picker-leading]")).toBeNull();
  });
});

describe("Report to Docket…", () => {
  it("opens on his line with the master Settings names, which ⌫ does not unpick, and sends as a report", async () => {
    h.target = MASTERS[0];
    const onClose = vi.fn();
    await act(async () => void render(<SendToThread ask={{ kind: "report", source: SOURCE }} onClose={onClose} />));
    expect(document.querySelector("[data-picker-leading]")?.textContent).toBe("To Core");
    await act(async () => fireEvent.keyDown(input(), { key: "Backspace" }));
    expect(document.querySelector("[data-picker-leading]")?.textContent).toBe("To Core");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Report" })));
    expect(h.sent).toEqual([["Core", SOURCE, "", true]]);
    expect(onClose).toHaveBeenCalled();
  });

  it("from inside the kept master itself it picks a thread for this once, keeping nothing", async () => {
    h.target = MASTERS[0];
    await act(async () => void render(<SendToThread ask={{ kind: "report", source: { ...SOURCE, sessionId: "Core" } }} onClose={vi.fn()} />));
    expect(document.querySelector("[data-picker-leading]")).toBeNull();
    expect(input().getAttribute("aria-label")).toBe("Report to thread");
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "R files" })));
    expect(h.saved).toEqual([]);
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(h.sent).toEqual([["R files", { ...SOURCE, sessionId: "Core" }, "", true]]);
  });

  it("the first report asks which master takes them, keeps the pick, then takes his line", async () => {
    await act(async () => void render(<SendToThread ask={{ kind: "report", source: SOURCE }} onClose={vi.fn()} />));
    expect(input().getAttribute("aria-label")).toBe("Pick a master for reports");
    // Masters alone.
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Core", "Work workspaces"]);
    expect(document.querySelectorAll("[data-picker-group]")).toHaveLength(0);
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(h.saved).toEqual(["Core"]);
    expect(h.sent).toEqual([]);
    expect(document.querySelector("[data-picker-leading]")?.textContent).toBe("To Core");
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(h.sent).toEqual([["Core", SOURCE, "", true]]);
  });

  it("a pick that could not be kept says so and sends nothing; from Settings the pick is all there is", async () => {
    h.failSave = true;
    const first = render(<SendToThread ask={{ kind: "report", source: SOURCE }} onClose={vi.fn()} />);
    await act(async () => fireEvent.keyDown(input(), { key: "Enter" }));
    expect(screen.getByRole("alert").textContent).toBe("Couldn't keep that pick. Try again.");
    expect(document.querySelector("[data-picker-leading]")).toBeNull();
    first.unmount();
    h.failSave = false;
    const onClose = vi.fn();
    await act(async () => void render(<SendToThread ask={{ kind: "target" }} onClose={onClose} />));
    await act(async () => fireEvent.click(screen.getByRole("option", { name: "Work workspaces" })));
    expect(h.saved).toEqual(["Work workspaces"]);
    expect(onClose).toHaveBeenCalled();
    expect(h.sent).toEqual([]);
  });
});

describe("Send to thread…, again and its files", () => {
  it("a send that did not go opens on the thread he picked, his line in the field, and ⌫ still goes back to the list (R1-S10)", () => {
    h.metas = [...MASTERS, ...THREADS];
    render(<SendToThread ask={{ kind: "send", source: SOURCE, again: { targetId: "R files", words: "Why?" } }} onClose={() => {}} />);
    expect(input().value).toBe("Why?");
    expect(document.body.textContent).toContain("R files");
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.keyDown(input(), { key: "Backspace" });
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("a retry whose thread is gone opens on the list, and his line is there once he picks another (R2-S7)", () => {
    h.metas = [...MASTERS, ...THREADS];
    render(<SendToThread ask={{ kind: "send", source: SOURCE, again: { targetId: "gone", words: "Why?" } }} onClose={() => {}} />);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input().value).toBe("Why?");
  });

  it("names the files that stay behind under the message, and nothing when all ride (R1-S11)", async () => {
    h.metas = [...MASTERS, ...THREADS];
    h.left = ["build.log", "shot.png"];
    const { unmount } = render(<SendToThread ask={{ kind: "send", source: SOURCE, again: { targetId: "Core", words: "" } }} onClose={() => {}} />);
    // The host's verdict lands a moment after the picker opens on the thread.
    await act(async () => {});
    expect(document.querySelector("[data-files-left]")!.textContent).toBe("Not sent: build.log, shot.png");
    unmount();
    h.left = [];
    render(<SendToThread ask={{ kind: "send", source: SOURCE, again: { targetId: "Core", words: "" } }} onClose={() => {}} />);
    await act(async () => {});
    expect(document.querySelector("[data-files-left]")).toBeNull();
  });
});
