// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AimTarget, Capture } from "@shared/aim";
import type { AimThread } from "@shared/aimTarget";
import { AimPage, found, movedNotes, type AimBridge, type SendAnswer, type SheetState, type TargetList } from "./AimPage";
import type { SendDeps } from "./send";

/* The marks sheet's page on a main and a host that stand in: what each key
   does, what goes where, what a failure brings back. */

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const thread = (sessionId: string, title: string, over: Partial<AimThread> = {}): AimThread => ({ environmentId: "box", sessionId, title, workspaceId: "harbor", projectId: "p1", master: false, updatedAt: 0, ...over });
const THREADS = [thread("tide", "Tide chart", { updatedAt: 9 }), thread("master", "Harbor master", { master: true, updatedAt: 5 }), thread("ferries", "Ferry timetable page", { updatedAt: 7 })];
const TARGETS: TargetList = {
  targets: [
    { kind: "thread", environmentId: "box", sessionId: "tide", title: "Tide chart", why: "open" },
    { kind: "thread", environmentId: "box", sessionId: "master", title: "Harbor master", why: "master" },
    { kind: "thread", environmentId: "box", sessionId: "ferries", title: "Ferry timetable page", why: "recent" },
    { kind: "new-thread", environmentId: "box", workspaceId: "harbor", workspace: "Harbor", projectId: "p1" },
    { kind: "new-chat" },
  ],
  threads: THREADS,
  computers: { local: "Studio", box: "The box" },
  environments: [],
};

const AIMING: SheetState = { phase: "aiming", aim: 1, marks: [{ n: 1, kind: "thing", what: 'button "Book a mooring"' }] };
const mark2 = { n: 2, kind: "area" as const, what: "area 240 × 96 at 620, 402 · picture only" };

let push: (state: SheetState) => void;
let shown: () => void;
let sendAnswer: SendAnswer;
let asked: { method: string; env: string; params: unknown }[];
let linkFails: Error | null;
let bridge: AimBridge & { [K in "send" | "sent" | "failed" | "cancel" | "size" | "pane"]: ReturnType<typeof vi.fn> };
let links: SendDeps & { busy: ReturnType<typeof vi.fn>; idle: ReturnType<typeof vi.fn> };

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

const capture = (target: AimTarget, notes: Record<number, string>): Capture => ({
  id: "cap1",
  at: 0,
  takenOn: "Studio",
  picture: { path: "/d/captures/cap1/picture.jpg", width: 920, height: 536, of: "window" },
  crops: [],
  marks: [{ n: 1, kind: "thing", rect: { x: 0, y: 0, w: 0.1, h: 0.1 }, note: notes[1] ?? "", what: 'button "Book a mooring"', source: { via: "ax", app: "TextEdit", window: "Untitled" } }],
  textPath: "/d/captures/cap1/capture.md",
  target,
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  asked = [];
  linkFails = null;
  push = () => {};
  shown = () => {};
  bridge = {
    state: () => Promise.resolve(null),
    targets: () => Promise.resolve(TARGETS),
    send: vi.fn((req: { notes: Record<number, string>; target?: AimTarget }) => Promise.resolve(sendAnswer.ok ? { ok: true as const, capture: capture(req.target!, req.notes) } : sendAnswer)),
    sent: vi.fn(),
    failed: vi.fn(),
    cancel: vi.fn(),
    size: vi.fn(),
    pane: vi.fn(),
    onState: (fn) => {
      push = (s) => act(() => fn(s));
      return () => {};
    },
    onShown: (fn) => {
      shown = () => act(() => fn());
      return () => {};
    },
    onHidden: () => () => {},
  };
  sendAnswer = { ok: true, capture: capture(TARGETS.targets[0]!, {}) };
  links = {
    link: async (env) => {
      if (linkFails) throw linkFails;
      return {
        request: async <T,>(method: string, params?: unknown) => {
          asked.push({ method, env, params });
          return (method === "session.events" ? { events: [] } : null) as T;
        },
      };
    },
    source: async () => ({ size: 1, sha256: "x", read: async () => "" }),
    upload: async (o) => ({ path: `/host/${o.name}`, size: 1 }) as never,
    busy: vi.fn(),
    idle: vi.fn(),
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(state: SheetState = AIMING) {
  render(<AimPage bridge={bridge} links={links} />);
  await flush();
  push(state);
  await flush();
}

const note = (n: number) => screen.getByLabelText(`Note for mark ${n}`) as HTMLTextAreaElement;

describe("the marks sheet", () => {
  it("draws nothing while no aim is under way", async () => {
    render(<AimPage bridge={bridge} links={links} />);
    await flush();
    expect(document.querySelector("[data-aim-sheet]")).toBeNull();
  });

  it("lists each mark with what was under it, and puts the caret in the newest mark's note", async () => {
    await open();
    expect(screen.getByText('Button "Book a mooring"')).toBeTruthy();
    expect(document.activeElement).toBe(note(1));
    push({ ...AIMING, marks: [...AIMING.marks, mark2] });
    await flush();
    expect(screen.getByText("Area 240 × 96")).toBeTruthy();
    expect(document.activeElement).toBe(note(2));
  });

  it("shows the destination Docket proposes, and sends nothing until he does", async () => {
    await open();
    expect(screen.getByRole("button", { name: "Send to" }).textContent).toContain("Tide chart");
    fireEvent.change(note(1), { target: { value: "Make it filled" } });
    await flush();
    expect(bridge.send).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });

  it("sends on Return to the thread shown, with his words, and reports where it went", async () => {
    await open();
    fireEvent.change(note(1), { target: { value: "Make it filled" } });
    fireEvent.keyDown(note(1), { key: "Enter" });
    await flush();
    expect(bridge.send).toHaveBeenCalledWith({ notes: { 1: "Make it filled" }, note: "", target: { kind: "thread", environmentId: "box", sessionId: "tide", title: "Tide chart" } });
    const sent = asked.find((a) => a.method === "session.send")!;
    expect(sent.env).toBe("box");
    expect(sent.params).toMatchObject({ sessionId: "tide", text: "Make it filled" });
    expect(bridge.sent).toHaveBeenCalledWith("cap1", { environmentId: "box", sessionId: "tide" }, expect.objectContaining({ sessionId: "tide" }));
    expect(bridge.failed).not.toHaveBeenCalled();
  });

  it("keeps a line break on Shift Return and does not send while he composes", async () => {
    await open();
    fireEvent.keyDown(note(1), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(note(1), { key: "Enter", isComposing: true });
    await flush();
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it("cancels on Escape and on the close", async () => {
    await open();
    fireEvent.keyDown(note(1), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(bridge.cancel).toHaveBeenCalledTimes(2);
  });

  it("cancels on Escape wherever the keyboard is, the destination button too", async () => {
    await open();
    screen.getByRole("button", { name: "Send to" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(bridge.cancel).toHaveBeenCalledTimes(2);
  });

  it("brings back a finish that failed with his words and Send held, and says why", async () => {
    await open();
    push({ phase: "failed", aim: 1, marks: [{ n: 1, kind: "thing", what: 'button "Book a mooring"', note: "Make it filled" }], why: "stalled", sendable: false });
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Not sent. Capture stopped before the picture was taken.");
    expect(note(1).value).toBe("Make it filled");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(note(1), { key: "Enter" });
    await flush();
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it("shows a picture of more than one window before it goes, and says a password app is never captured", async () => {
    await open({ ...AIMING, skipped: "1Password" });
    expect(screen.getByText("1Password is never captured")).toBeTruthy();
    push({ phase: "ready", aim: 1, marks: AIMING.marks, captureId: "cap1", picture: "data:image/jpeg;base64,AA==", sendable: true });
    await flush();
    expect(screen.queryByText("1Password is never captured")).toBeNull();
    expect((screen.getByAltText("What goes") as HTMLImageElement).src).toContain("data:image/jpeg");
  });

  it("opens the list on one press: the leads with why, then Recent, then the two new ones", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Send to" }));
    await flush();
    const list = screen.getByRole("listbox", { name: "Send to" });
    const options = within(list).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Tide chartOpen now", "Harbor masterMaster", "Ferry timetable page", "New thread in Harbor", "New chat"]);
    expect(options[0]!.getAttribute("aria-selected")).toBe("true");
    expect(within(list).getByText("Recent")).toBeTruthy();
  });

  it("picks another thread with the arrows and Return, and sends there", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Send to" }));
    await flush();
    const field = screen.getByRole("combobox", { name: "Find a thread" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    await flush();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Send to" }).textContent).toContain("Harbor master");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await flush();
    expect(asked.find((a) => a.method === "session.send")!.params).toMatchObject({ sessionId: "master" });
  });

  it("finds a thread by his words, masters first, and says so when none matches", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Send to" }));
    await flush();
    const field = screen.getByRole("combobox", { name: "Find a thread" });
    fireEvent.change(field, { target: { value: "r" } });
    await flush();
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Harbor master", "Tide chart", "Ferry timetable page"]);
    fireEvent.change(field, { target: { value: "zzz" } });
    await flush();
    expect(screen.getByText("No thread by that name")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    await flush();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(bridge.cancel).not.toHaveBeenCalled();
  });

  it("follows a removed mark: his words stay with the mark they were for", async () => {
    await open({ ...AIMING, marks: [...AIMING.marks, mark2, { n: 3, kind: "thing", what: 'link "Moorings"' }] });
    fireEvent.change(note(1), { target: { value: "first" } });
    fireEvent.change(note(3), { target: { value: "third" } });
    push({ phase: "aiming", aim: 1, marks: [AIMING.marks[0]!, { n: 2, kind: "thing", what: 'link "Moorings"' }], moved: [[3, 2]] });
    await flush();
    expect(note(1).value).toBe("first");
    expect(note(2).value).toBe("third");
  });

  it("starts each aim with empty notes and the proposed thread again", async () => {
    await open();
    fireEvent.change(note(1), { target: { value: "old words" } });
    push({ ...AIMING, aim: 2 });
    await flush();
    expect(note(1).value).toBe("");
  });

  it("tells main a send failed, with the reason, and shows it with his words back", async () => {
    linkFails = Object.assign(new Error("unreachable"), { name: "SendFailure", why: "unreachable" });
    await open();
    fireEvent.change(note(1), { target: { value: "Make it filled" } });
    fireEvent.keyDown(note(1), { key: "Enter" });
    await flush();
    expect(bridge.failed).toHaveBeenCalledWith("cap1", "undelivered");
    expect(bridge.sent).not.toHaveBeenCalled();
    push({ phase: "failed", aim: 1, marks: [{ n: 1, kind: "thing", what: 'button "Book a mooring"', note: "Make it filled" }], captureId: "cap1", why: "unreachable" });
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Not sent. The box is out of reach.");
    expect(note(1).value).toBe("Make it filled");
  });

  it("takes a whole window with one note", async () => {
    await open({ phase: "ready", aim: 1, marks: [], window: { app: "TextEdit", title: "Untitled" }, captureId: "cap1" });
    expect(screen.getByText("TextEdit — Untitled · with its text")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "See this" } });
    fireEvent.keyDown(screen.getByLabelText("Note"), { key: "Enter" });
    await flush();
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ note: "See this", notes: {} }));
  });

  it("says what an aim he asked for needs, with the press that opens its pane", async () => {
    await open({ phase: "refused", aim: 1, marks: [], why: "screen-recording" });
    expect(screen.getByRole("alert").textContent).toBe("Capture needs Screen Recording to see other apps");
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(bridge.pane).toHaveBeenCalledWith("screen-recording");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("holds Send until this computer has said where it can go", async () => {
    bridge.targets = () => new Promise(() => {});
    await open();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(note(1), { key: "Enter" });
    await flush();
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it("puts the caret back in the newest note when the window shows", async () => {
    await open();
    (document.activeElement as HTMLElement).blur();
    shown();
    expect(document.activeElement).toBe(note(1));
  });

  it("reports its height so the window follows the page", async () => {
    await open();
    expect(bridge.size).toHaveBeenCalled();
  });
});

describe("the sheet's rules", () => {
  it("moves notes with their marks", () => {
    expect(movedNotes({ 1: "a", 2: "b", 3: "c" }, [{ n: 1 }, { n: 2 }], [[3, 2]])).toEqual({ 1: "a", 2: "c" });
    expect(movedNotes({ 2: "b" }, [{ n: 1 }], [[2, 1]])).toEqual({ 1: "b" });
  });

  it("finds threads by title, masters first, in the order given", () => {
    expect(found(THREADS, " har ").map((t) => t.kind === "thread" && t.sessionId)).toEqual(["master", "tide"]);
    expect(found(THREADS, "")).toEqual([]);
  });
});
