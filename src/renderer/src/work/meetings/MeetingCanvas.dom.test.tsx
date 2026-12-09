// @vitest-environment jsdom
/**
 * The meeting canvas in the real pane (docs/agents/work-meetings.md "The
 * canvas"): a host that answers `work.canvas.list` and `work.meetings.*`,
 * the kind's chunk loaded through the registry, and the frame's stepper,
 * state line and selection bar fed by it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Meeting } from "@shared/contract-work-meetings";
import type { CanvasItem } from "@shared/work";
import { openMenus } from "../../chrome/menuRows";
import { canvasItem, fakeHost } from "../canvas/testkit";
import { SAMPLE_NOTES, sampleMeeting } from "./sample";

const host = vi.hoisted(() => ({
  current: null as ReturnType<typeof import("../canvas/testkit").fakeHost> | null,
  pushes: new Set<(push: never) => void>(),
  opens: new Set<() => void>(),
  meeting: null as Meeting | null,
  calls: [] as { method: string; params: Record<string, unknown> }[],
  decide: null as null | ((params: Record<string, unknown>) => unknown),
  down: false,
  hold: null as Promise<void> | null,
  refuseStart: false,
  recording: null as null | ((params: Record<string, unknown>) => unknown),
}));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    connected: true,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (!method.startsWith("work.meetings.")) return host.current!.link.request(method, params);
      host.calls.push({ method, params });
      if (method === "work.meetings.get") {
        if (host.hold) await host.hold;
        if (host.down) throw new Error("socket closed");
        return { meeting: host.meeting };
      }
      if (method === "work.meetings.start") {
        if (host.refuseStart) throw new Error("socket closed");
        host.meeting = sampleMeeting({ status: "transcribing", segments: [], rev: (host.meeting?.rev ?? 0) + 1 });
        return { meeting: host.meeting };
      }
      if (method === "work.meetings.decide") return host.decide!(params);
      if (method === "work.meetings.voices") return { voices: [] };
      if (method === "work.meetings.recording") return host.recording!(params);
      throw new Error(`unexpected ${method}`);
    },
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
    onClose: () => () => undefined,
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, environment: () => undefined, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});

import { CanvasSeat } from "../canvas/CanvasSeat";
import { canvasOf, resetCanvasStore } from "../canvas/store";
import { resetMeetings } from "./data";

const ITEM: CanvasItem = canvasItem("m1", { kind: "meeting", title: "Staff sync, Nov 16", source: { at: "file", host: "local", path: "/files/Staff sync.m4a" } });

beforeEach(async () => {
  HTMLElement.prototype.setPointerCapture ??= () => undefined;
  HTMLElement.prototype.releasePointerCapture ??= () => undefined;
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => undefined;
  localStorage.clear();
  resetCanvasStore();
  resetMeetings();
  host.calls = [];
  host.decide = null;
  host.down = false;
  host.hold = null;
  host.refuseStart = false;
  await new Promise<void>((done) => openMenus(done));
});
afterEach(cleanup);

async function seat(meeting: Meeting | null, item: CanvasItem = ITEM) {
  host.meeting = meeting;
  host.current = fakeHost([item], host as never);
  const view = render(
    <CanvasSeat session={{ id: "t1", environmentId: "local" }}>
      <div data-testid="thread" />
    </CanvasSeat>,
  );
  await waitFor(() => expect(canvasOf("t1").loaded).toBe(true));
  await waitFor(() => expect(view.container.querySelector("[data-meeting], [data-meeting-empty], [data-region][data-bones], [data-meeting-failed], [data-canvas-failed], [data-canvas-state]")).toBeTruthy());
  await act(async () => {});
  return view;
}
const push = (meeting: Meeting): void => {
  host.meeting = meeting;
  for (const listener of host.pushes) (listener as (p: unknown) => void)({ push: "work.meetings", itemId: meeting.itemId, sessionId: "t1", rev: meeting.rev, status: meeting.status });
};
const time = (container: HTMLElement): string => container.querySelector("[data-meeting-player] .tabular-nums")!.textContent!;

describe("the meeting canvas", () => {
  it("draws the player over the turns: a name and its minute over the words, a click on a turn seeks", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    expect(time(container)).toBe("0:00 / 42:10");
    expect(container.querySelectorAll("[data-meeting-wave] > span[class*='flex-1']")).toHaveLength(100);
    const turn = container.querySelector('[data-turn="s7"]') as HTMLElement;
    expect(turn.textContent).toContain("Landon15:02The contract lists a 200 amp drop");
    // The name on the head's left edge, its minute on the right, never trailing the name (round 1 of area P, R1-O4).
    const head = turn.querySelector("[data-turn-who]")!.parentElement!;
    expect(head.className).toContain("justify-between");
    expect(head.lastElementChild!.textContent).toBe("15:02");
    expect(head.lastElementChild!.className).toContain("shrink-0");
    fireEvent.click(turn);
    expect(time(container)).toBe("15:02 / 42:10");
    expect(screen.getByRole("slider", { name: "Position" }).getAttribute("aria-valuenow")).toBe("902");
    // The turn playing sits on the muted fill.
    expect(turn.getAttribute("aria-current")).toBe("true");
    // The bar holds the mode and Find, and no Notes switch while there are no notes.
    expect(container.querySelector("[data-canvas-bar]")!.textContent).toContain("Agent writes");
    expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
  });

  it("a click on a decision's minute seeks the player to it", async () => {
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Notes" })).toBeTruthy());
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    await waitFor(() => expect(container.querySelector("[data-meeting-notes]")).toBeTruthy());
    const notes = container.querySelector("[data-meeting-notes]") as HTMLElement;
    expect([...notes.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Decided", "To do", "Open questions"]);
    const decision = notes.querySelector('[data-note="d2"]') as HTMLElement;
    expect(decision.textContent).toBe("The LAN is in the ballroom on April 10, $2,400 with the RecWell discount15:41");
    fireEvent.click(within(decision).getByRole("button", { name: "Play from 15:41" }));
    expect(time(container)).toBe("15:41 / 42:10");
    expect(screen.getByRole("slider", { name: "Position" }).getAttribute("aria-valuenow")).toBe("941");
    // Its Undo sits in the bar's end while no task waits... here three wait, so the stepper has the slot.
    expect(within(container.querySelector("[data-canvas-bar]") as HTMLElement).getByText("1/3")).toBeTruthy();
  });

  it("the Notes and Transcript switch is the form's 24px switch, and stays in a narrow bar while no tasks wait", async () => {
    const calm = await seat(sampleMeeting({ notes: { ...SAMPLE_NOTES, actions: SAMPLE_NOTES.actions.map((a) => ({ ...a, state: "filed" as const })) } }));
    await screen.findByRole("tab", { name: "Notes" });
    const kept = calm.container.querySelector("[data-canvas-bar] [role=tablist]")!.parentElement as HTMLElement;
    expect(kept.hasAttribute("data-narrow-hide")).toBe(false);
    expect(kept.className).not.toContain("@max-[560px]/bar:hidden");
    calm.unmount();
  });

  // Council round 1 (R1-B22): with tasks waiting, Notes and the transcript stay in reach in a narrow bar.
  it("the switch stays whole in a narrow bar while tasks wait to be stepped through", async () => {
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    const notes = await screen.findByRole("tab", { name: "Notes" });
    const list = screen.getByRole("tablist", { name: "Show" });
    expect(list.className).toContain("relative");
    expect(list.className).toContain("p-0.5");
    expect(list.className).toContain("group-data-[orientation=horizontal]/tabs:h-6");
    // The pill glides under the triggers, which lift nothing of their own.
    for (const tab of [notes, screen.getByRole("tab", { name: "Transcript" })]) expect(tab.className).toContain("group-data-[variant=default]/tabs-list:data-active:bg-transparent");
    const root = list.parentElement as HTMLElement;
    expect(within(container.querySelector("[data-canvas-bar]") as HTMLElement).getByText("1/3")).toBeTruthy();
    expect(root.className).toContain("shrink-0");
    expect(root.hasAttribute("data-narrow-hide")).toBe(false);
    expect(root.className).not.toContain("@max-[560px]/bar:hidden");
  });

  it("an open Find can narrow but keeps its field whole", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    const field = (await screen.findByRole("textbox", { name: "Find in the transcript" })).closest("[data-slot=input-group]")!;
    expect(field.className).toContain("min-w-24");
    expect(field.className).toContain("shrink");
  });

  it("tasks wait at their turn, tinted; the stepper steps through them and Accept files the current one", async () => {
    host.decide = (params) => {
      const ids = params.actionIds as string[];
      host.meeting = sampleMeeting({ rev: 5, notes: { ...SAMPLE_NOTES, actions: SAMPLE_NOTES.actions.map((a) => (ids.includes(a.id) ? { ...a, state: "filed" as const, lifeosTaskId: "t9" } : a)) } });
      return { meeting: host.meeting, failed: [] };
    };
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    await waitFor(() => expect(container.querySelector('[data-task="a1"]')).toBeTruthy());
    const row = container.querySelector('[data-turn="s2"] [data-task="a1"]') as HTMLElement;
    expect(row.getAttribute("data-state")).toBe("proposed");
    // Round 3 of area P (R3-O1): the due ends the row on its right edge, tabular, as a Tasks row's does.
    const due = row.querySelector<HTMLElement>("[data-task-due]")!;
    expect(due.textContent).toBe("Nov 20");
    expect(due.className).toContain("ms-auto");
    expect(due.className).toContain("tabular-nums");
    expect(row.hasAttribute("data-current")).toBe(true);
    // The filed one shows as LifeOS's and is not counted.
    expect(container.querySelector('[data-task="a4"]')!.getAttribute("data-state")).toBe("filed");
    const bar = container.querySelector("[data-canvas-bar]") as HTMLElement;
    fireEvent.click(within(bar).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(within(bar).getByText("2/3")).toBeTruthy());
    expect(time(container)).toBe("16:40 / 42:10");
    fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(host.calls.find((c) => c.method === "work.meetings.decide")?.params).toEqual({ itemId: "m1", actionIds: ["a2"], decision: "accept" }));
    await waitFor(() => expect(container.querySelector('[data-task="a2"]')!.getAttribute("data-state")).toBe("filed"));
    expect(within(bar).getByText("1/2")).toBeTruthy();
  });

  // Council round 2, sitting B (Sol, the meeting canvas 1): a pointer could pick a proposal to step to it; Tab could not.
  it("a waiting task is one press the keyboard reaches, stepping the review to it; a filed one is no press", async () => {
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    await waitFor(() => expect(container.querySelector('[data-task="a1"]')).toBeTruthy());
    const bar = container.querySelector("[data-canvas-bar]") as HTMLElement;
    const second = container.querySelector('[data-task="a2"] > [data-row-open]') as HTMLButtonElement;
    expect(second.tagName).toBe("BUTTON");
    expect(second.getAttribute("aria-label")).toMatch(/^Review /);
    expect(container.querySelector('[data-task="a4"] > [data-row-open]')).toBeNull();
    // Round 3: a proposal is a row's main press, 32px at least.
    expect(container.querySelector('[data-task="a2"]')!.className.split(" ")).toContain("min-h-8");
    second.focus();
    fireEvent.click(second);
    await waitFor(() => expect(within(bar).getByText("2/3")).toBeTruthy());
    expect(container.querySelector('[data-task="a2"]')!.hasAttribute("data-current")).toBe(true);
  });

  it("a task LifeOS would not take stays waiting, and the state line says why with Retry", async () => {
    // The host's "not connected" is any state but connected: the line never claims he is signed out.
    host.decide = () => ({ meeting: host.meeting, failed: [{ id: "a1", error: "LifeOS is not connected on this host." }] });
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    const bar = await waitFor(() => container.querySelector("[data-canvas-bar]") as HTMLElement);
    await waitFor(() => expect(within(bar).getByText("1/3")).toBeTruthy());
    fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")?.textContent).toContain("cannot use LifeOS now. See why under Settings, Connections."));
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  /** Council round 10 (Sol kinds 1): a task is filed through the host's own LifeOS session, so Accept waits for it. */
  it("while the host's LifeOS is down, Accept and Accept all give way to the one line with its press; Reject, the turns and playback stay", async () => {
    const { resetLifeos, setLifeosStatus } = await import("../shell/lifeos");
    const { registry } = await import("../../lib/connection");
    // The line names the computer the recording's item is on.
    Object.assign(registry, { environment: (id: string) => ({ id, name: "The box" }) });
    const st = (state: string) => ({ lifeos: { state }, keys: [] }) as never;
    host.decide = () => ({ meeting: host.meeting, failed: [{ id: "a1", error: "LifeOS is not connected on this host." }] });
    try {
      const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
      const bar = await waitFor(() => container.querySelector("[data-canvas-bar]") as HTMLElement);
      await waitFor(() => expect(within(bar).getByText("1/3")).toBeTruthy());
      // A filing that failed before the drop gives way to the line: a new cause replaces the old.
      fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
      await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")).toBeTruthy());
      act(() => setLifeosStatus("local", st("signed-out")));
      await waitFor(() => expect(container.querySelector("[data-tasks-down]")?.textContent).toBe("Not signed in to LifeOS on the boxSign in"));
      expect(container.querySelector("[data-canvas-state=failed]")).toBeNull();
      expect(within(bar).queryByRole("button", { name: "Accept" })).toBeNull();
      expect(within(bar).getByRole("button", { name: "Reject" })).toBeTruthy();
      expect(container.querySelector("[data-meeting-player]")).toBeTruthy();
      expect(container.querySelector('[data-turn="s2"]')).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      const rows = (await screen.findAllByRole("menuitem")).map((row) => row.textContent);
      expect(rows).toContain("Reject all");
      expect(rows).not.toContain("Accept all");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      // Back: the line goes by itself and Accept is offered again.
      act(() => setLifeosStatus("local", st("connected")));
      await waitFor(() => expect(container.querySelector("[data-tasks-down]")).toBeNull());
      expect(within(bar).getByRole("button", { name: "Accept" })).toBeTruthy();
    } finally {
      resetLifeos();
      Object.assign(registry, { environment: () => undefined });
    }
  });

  /** Council round 11 (Sol kinds 1 and 2, Opus kinds 2): connecting is a wait, and a filing error goes once the host is back. */
  it("while the host's LifeOS connects, Accept and Accept all are held under the one wait with no press; an old filing error goes then, and on connected", async () => {
    const { resetLifeos, setLifeosStatus } = await import("../shell/lifeos");
    const { registry } = await import("../../lib/connection");
    Object.assign(registry, { environment: (id: string) => ({ id, name: "The box" }) });
    const st = (state: string) => ({ lifeos: { state }, keys: [] }) as never;
    host.decide = () => ({ meeting: host.meeting, failed: [{ id: "a1", error: "LifeOS is not connected on this host." }] });
    try {
      act(() => setLifeosStatus("local", st("connected")));
      const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
      const bar = await waitFor(() => container.querySelector("[data-canvas-bar]") as HTMLElement);
      await waitFor(() => expect(within(bar).getByText("1/3")).toBeTruthy());
      fireEvent.click(within(bar).getByRole("button", { name: "Accept" }));
      await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")).toBeTruthy());
      // A status heard since the failure that says connected ends the old line and its Retry.
      act(() => setLifeosStatus("local", st("connected")));
      await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")).toBeNull());
      act(() => setLifeosStatus("local", st("connecting")));
      const wait = await waitFor(() => container.querySelector("[data-tasks-down]") as HTMLElement);
      expect(wait.textContent).toBe("LifeOS is still connecting on the box");
      expect(within(wait).queryByRole("button")).toBeNull();
      expect(within(bar).queryByRole("button", { name: "Accept" })).toBeNull();
      expect(within(bar).getByRole("button", { name: "Reject" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      const rows = (await screen.findAllByRole("menuitem")).map((row) => row.textContent);
      expect(rows).not.toContain("Accept all");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      act(() => setLifeosStatus("local", st("connected")));
      await waitFor(() => expect(container.querySelector("[data-tasks-down]")).toBeNull());
      expect(within(bar).getByRole("button", { name: "Accept" })).toBeTruthy();
    } finally {
      resetLifeos();
      Object.assign(registry, { environment: () => undefined });
    }
  });

  it("Find marks every hit, steps the current one, and says how many", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    const field = screen.getByRole("textbox", { name: "Find in the transcript" });
    fireEvent.change(field, { target: { value: "friday" } });
    await waitFor(() => expect(container.querySelector("[data-meeting-find]")!.textContent).toContain("1/3"));
    expect(container.querySelectorAll("mark[data-hit]")).toHaveLength(3);
    expect(container.querySelector('[data-turn="s1"] mark[data-hit=current]')).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(container.querySelector('[data-turn="s2"] mark[data-hit=current]')).toBeTruthy());
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(container.querySelectorAll("mark[data-hit]")).toHaveLength(0));
  });

  it("Escape and Close find give the focus back to Find, never to the body", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    const bar = container.querySelector("[data-canvas-bar]") as HTMLElement;
    fireEvent.click(within(bar).getByRole("button", { name: "Find" }));
    const field = await screen.findByRole("textbox", { name: "Find in the transcript" });
    act(() => field.focus());
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Find" })));
    fireEvent.click(within(bar).getByRole("button", { name: "Find" }));
    act(() => within(bar).getByRole("button", { name: "Close find" }).focus());
    fireEvent.click(within(bar).getByRole("button", { name: "Close find" }));
    await waitFor(() => expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Find" })));
    expect(document.activeElement).not.toBe(document.body);
    // The transcript pane is where the focus goes when the bar holds no Find: focusable from code, no Tab stop of its own.
    expect(container.querySelector('[data-meeting-pane="m1"]')!.getAttribute("tabindex")).toBe("-1");
  });

  it("while it transcribes: the turns heard so far, the working line, turns still to come; a push with a newer rev fetches it again", async () => {
    const busy = sampleMeeting({ status: "transcribing", rev: 2, segments: sampleMeeting().segments.slice(0, 4), progress: { phase: "words", done: 840, total: 2530 } });
    const { container } = await seat(busy);
    await waitFor(() => expect(container.querySelector("[data-meeting=transcribing]")).toBeTruthy());
    // The turns heard, then the turns still to come drawn from sample words as bones, unseen and inert.
    const heard = () => [...container.querySelectorAll("[data-turn]")].filter((turn) => !turn.closest("[skullet-loading]"));
    expect(heard()).toHaveLength(4);
    expect(container.querySelector("[data-meeting-progress] [role=status]")!.textContent).toBe("Transcribing, 14 of 42 minutes");
    const toCome = container.querySelector("[data-meeting-progress] [data-region][data-bones] [skullet-loading]")!;
    expect(toCome.getAttribute("aria-hidden")).toBe("true");
    expect(toCome.querySelectorAll("[data-turn]")).toHaveLength(2);
    expect(container.querySelector("[data-slot=skeleton]")).toBeNull();
    await act(async () => push(sampleMeeting({ rev: 3 })));
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    expect(heard()).toHaveLength(14);
  });

  it("an item opened on a file starts it once; could not transcribe says why, keeps the player and tries again", async () => {
    const { container } = await seat(null);
    await waitFor(() => expect(host.calls.filter((c) => c.method === "work.meetings.start")).toHaveLength(1));
    await act(async () => push(sampleMeeting({ status: "failed", rev: 9, segments: [], error: "It stopped when the computer restarted. The recording is fine." })));
    await waitFor(() => expect(container.querySelector("[data-meeting-failed]")).toBeTruthy());
    expect(container.querySelector("[data-meeting-failed]")!.textContent).toContain("Could not transcribeIt stopped when the computer restarted. The recording is fine.");
    expect(container.querySelector("[data-meeting-player]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(host.calls.filter((c) => c.method === "work.meetings.start")).toHaveLength(2));
  });

  // Council round 1 (R1-B24): Find is offered only over a transcript it can search.
  it("offers no Find over a recording with no transcript", async () => {
    const { container } = await seat(sampleMeeting({ status: "failed", rev: 9, segments: [], error: "It stopped when the computer restarted. The recording is fine." }));
    await waitFor(() => expect(container.querySelector("[data-meeting-failed]")).toBeTruthy());
    expect(within(container.querySelector("[data-canvas-bar]") as HTMLElement).queryByRole("button", { name: "Find" })).toBeNull();
  });

  it("could not transcribe never shows a host's id: a line never written for him leaves the title alone", async () => {
    const { container } = await seat(null);
    await waitFor(() => expect(host.calls.filter((c) => c.method === "work.meetings.start")).toHaveLength(1));
    await act(async () => push(sampleMeeting({ status: "failed", rev: 9, segments: [], error: "It stopped when env_k3Jd9sLq2 restarted. The recording is fine." })));
    await waitFor(() => expect(container.querySelector("[data-meeting-failed]")).toBeTruthy());
    expect(container.querySelector("[data-meeting-failed]")!.textContent).not.toContain("env_");
    expect(container.querySelector("[data-meeting-failed]")!.textContent).toContain("Could not transcribe");
  });

  it("a mail's recording starts once its file has come to the host, as a file of his does", async () => {
    const MAIL = { ...ITEM, title: "Voice memo.m4a", source: { at: "mail", threadId: "mt1", messageId: "mm1", partId: "2", name: "Voice memo.m4a" } } as CanvasItem;
    host.meeting = null;
    host.current = fakeHost([MAIL], host as never);
    const plain = host.current.link.request;
    let arrive!: (v: unknown) => void;
    host.current.link.request = (method: string, params?: Record<string, unknown>) => (method === "work.canvas.fetch" ? new Promise((r) => (arrive = r)) : plain(method, params));
    render(
      <CanvasSeat session={{ id: "t1", environmentId: "local" }}>
        <div data-testid="thread" />
      </CanvasSeat>,
    );
    await waitFor(() => expect(canvasOf("t1").loaded).toBe(true));
    await act(async () => {});
    expect(host.calls.some((c) => c.method === "work.meetings.start")).toBe(false);
    await act(async () => arrive({ size: 5 }));
    await waitFor(() => expect(host.calls.filter((c) => c.method === "work.meetings.start")).toHaveLength(1));
  });

  it("an item with no file yet offers one Choose a file", async () => {
    const { container } = await seat(null, { ...ITEM, source: { at: "thread" } });
    await waitFor(() => expect(container.querySelector("[data-meeting-empty]")).toBeTruthy());
    expect(container.querySelector("[data-meeting-empty]")!.textContent).toBe("Drop a recordingAudio, video or a transcript, from any meeting.Choose a file");
    expect(host.calls.some((c) => c.method === "work.meetings.start")).toBe(false);
    // Nothing in the bar yet, so no bar is drawn: its Bar renders nothing (F2).
    const bar = container.querySelector("[data-canvas-bar]");
    expect(bar === null || bar.matches(":has([data-canvas-tools]:empty)")).toBe(true);
    // and More holds the frame's rows alone. Open… and Open from Google… open a new tab of the file's own kind
    // (work-canvas.md "Opening a file from outside"); Choose a file fills this meeting, so neither says the same thing.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect((await screen.findAllByRole("menuitem")).map((row) => row.textContent)).toEqual(["Open…", "Open from Google…", "Close"]);
  });

  it("offers Export transcript first in More once there is a transcript, and saves the turns as text", async () => {
    const clicked: { name: string; href: string }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ name: this.download, href: this.href });
    });
    // jsdom has no object URLs
    const made = vi.fn((_blob: Blob) => "blob:transcript");
    const was = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => undefined });
    try {
      await seat(sampleMeeting({ title: "Staff sync.m4a" }));
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      const rows = (await screen.findAllByRole("menuitem")).map((row) => row.textContent);
      expect(rows[0]).toBe("Export transcript");
      fireEvent.click(screen.getByRole("menuitem", { name: "Export transcript" }));
      await waitFor(() => expect(clicked).toEqual([{ name: "Staff sync.txt", href: "blob:transcript" }]));
      expect(await (made.mock.calls[0][0] as Blob).text()).toMatch(/^Staff sync\.m4a\n\n10:52 Dana Lee\n/);
    } finally {
      click.mockRestore();
      Object.assign(URL, { createObjectURL: was.create, revokeObjectURL: was.revoke });
    }
  });

  it("Download recording saves the original as it was dropped, read in ranges, and takes no second press while it comes", async () => {
    const clicked: { name: string; href: string }[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ name: this.download, href: this.href });
    });
    const made = vi.fn((_blob: Blob) => "blob:recording");
    const was = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => undefined });
    // two ranges; the second waits until the test lets it go
    const body = "x".repeat(2 * 1024 * 1024) + "tail";
    let release!: () => void;
    const second = new Promise<void>((r) => (release = r));
    host.recording = async (params) => {
      const offset = params.offset as number;
      if (offset > 0) await second;
      const part = body.slice(offset, offset + (params.length as number));
      return { name: "Staff sync.mov", size: body.length, dataBase64: btoa(part) };
    };
    try {
      await seat(sampleMeeting({ title: "Staff sync.mov" }));
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      expect((await screen.findAllByRole("menuitem")).map((row) => row.textContent).slice(0, 2)).toEqual(["Export transcript", "Download recording"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Download recording" }));
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      const busy = await screen.findByRole("menuitem", { name: /^Downloading… \d+%$/ });
      expect(busy.getAttribute("aria-disabled") ?? busy.getAttribute("data-disabled")).not.toBeNull();
      release();
      await waitFor(() => expect(clicked).toEqual([{ name: "Staff sync.mov", href: "blob:recording" }]));
      expect(await (made.mock.calls[0][0] as Blob).text()).toBe(body);
      expect(host.calls.filter((c) => c.method === "work.meetings.recording").map((c) => c.params.offset)).toEqual([0, 2 * 1024 * 1024]);
    } finally {
      click.mockRestore();
      Object.assign(URL, { createObjectURL: was.create, revokeObjectURL: was.revoke });
    }
  });

  it("in the desktop app Download recording writes each range to the file he picks, and a cancelled pick reads nothing", async () => {
    const body = "y".repeat(2 * 1024 * 1024) + "end";
    host.recording = async (params) => ({ name: "Staff sync.m4a", size: body.length, dataBase64: btoa(body.slice(params.offset as number, (params.offset as number) + (params.length as number))) });
    const written: string[] = [];
    let closed = false;
    let cancel = true;
    const asked: string[] = [];
    const picker = vi.fn(async (o: { suggestedName: string }) => {
      asked.push(o.suggestedName);
      if (cancel) throw new DOMException("The user aborted a request.", "AbortError");
      return { createWritable: async () => ({ write: async (part: Uint8Array) => void written.push(new TextDecoder().decode(part)), close: async () => void (closed = true) }) };
    });
    Object.assign(window, { showSaveFilePicker: picker });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    try {
      await seat(sampleMeeting({ title: "Staff sync" }));
      const download = async () => {
        fireEvent.click(screen.getByRole("button", { name: "More" }));
        fireEvent.click(await screen.findByRole("menuitem", { name: "Download recording" }));
      };
      await download();
      await waitFor(() => expect(asked).toEqual(["Staff sync.m4a"]));
      expect(host.calls.filter((c) => c.method === "work.meetings.recording")).toHaveLength(0);
      cancel = false;
      await download();
      await waitFor(() => expect(closed).toBe(true));
      expect(written.join("")).toBe(body);
      expect(written).toHaveLength(2);
      expect(click).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    }
  });

  it("marks a task that waits with the add-task glyph and a filed one with LifeOS's", async () => {
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    await waitFor(() => expect(container.querySelector('[data-task="a1"]')).toBeTruthy());
    expect(container.querySelector('[data-task="a1"] [aria-label="Waiting for you"]')).toBeTruthy();
    const filed = container.querySelector('[data-task="a4"] [aria-label="In LifeOS"]')!;
    expect(filed.querySelector("circle")?.getAttribute("r")).toBe("9");
  });

  it("an unnamed speaker whose voice is near a kept one shows the name offered at its first turn, never applied", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector('[data-turn="s10"]')).toBeTruthy());
    const turn = container.querySelector<HTMLElement>('[data-turn="s10"]')!;
    // Round 2 of area P (R2-O1): the guess stacks under the name on its edge; the name and the minute stay one line.
    const head = turn.querySelector("[data-turn-who]")!.parentElement!;
    expect(head.textContent).toBe("Speaker 416:03");
    const hint = turn.querySelector<HTMLElement>("[data-turn-hint]")!;
    expect(hint.textContent).toBe("Sounds like Coach Reyes");
    expect(hint.previousElementSibling).toBe(head);
    expect(hint.className).toContain("text-xs");
    expect(hint.className).toContain("text-muted-foreground");
    // The guess is taken where it always was: the name's press opens the popover that offers Use.
    fireEvent.click(within(head).getByRole("button", { name: "Speaker 4" }));
    expect(await screen.findByRole("button", { name: "Use" })).toBeTruthy();
    // A turn with no guess draws nothing between its head and its words, so it keeps its height.
    const plain = container.querySelector<HTMLElement>('[data-turn="s7"]')!;
    expect(plain.querySelector("[data-turn-hint]")).toBeNull();
    expect(plain.querySelector("[data-turn-who]")!.parentElement!.nextElementSibling!.tagName).toBe("P");
    expect(plain.querySelector("[data-turn-who]")!.parentElement!.nextElementSibling!.className).toContain("leading-[22px]");
  });

  it("a host that does not answer says so as the centred failure with Retry, never as an empty meeting", async () => {
    host.down = true;
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-canvas-failed]")?.textContent).toContain("Couldn't open this meeting"));
    expect(container.querySelector("[data-canvas-state=failed]")).toBeNull();
    expect(container.querySelector("[data-meeting-empty]")).toBeNull();
    // Said once: no bones sweep under it, and the bar holds no bone.
    expect(container.querySelector("[data-region][data-bones]")).toBeNull();
    expect(container.querySelector("[data-meeting-bar-bone]")).toBeNull();
    host.down = false;
    // Council round 12 (the walk): Retry handed back nothing, so it never spun. The failure stays, Retry spinning, until the answer.
    let go!: () => void;
    host.hold = new Promise((r) => (go = r));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => new Promise((settle) => setTimeout(settle, 10)));
    expect(container.querySelector("[data-canvas-failed]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).not.toBeNull();
    host.hold = null;
    await act(async () => go());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    expect(container.querySelector("[data-canvas-state]")).toBeNull();
  });

  it("Find gives way to the stepper while tasks wait, and comes back once none do", async () => {
    host.decide = (params) => {
      const ids = params.actionIds as string[];
      host.meeting = sampleMeeting({ rev: 5, notes: { ...SAMPLE_NOTES, actions: SAMPLE_NOTES.actions.map((a) => (ids.includes(a.id) ? { ...a, state: "filed" as const, lifeosTaskId: "t9" } : a)) } });
      return { meeting: host.meeting, failed: [] };
    };
    const { container } = await seat(sampleMeeting({ notes: SAMPLE_NOTES }));
    const bar = await waitFor(() => container.querySelector("[data-canvas-bar]") as HTMLElement);
    await waitFor(() => expect(within(bar).getByText("1/3")).toBeTruthy());
    expect(within(bar).queryByRole("button", { name: "Find" })).toBeNull();
    const waiting = SAMPLE_NOTES.actions.filter((a) => a.state === "proposed").map((a) => a.id);
    await act(async () => {
      await host.decide!({ actionIds: waiting });
      push(host.meeting!);
    });
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Find" })).toBeTruthy());
    expect(within(bar).queryByRole("toolbar", { name: "Review changes" })).toBeNull();
  });

  it("while the meeting loads the bar holds a bone where its tools will be", async () => {
    let release!: () => void;
    host.hold = new Promise<void>((r) => (release = r));
    const { container } = await seat(sampleMeeting());
    // The transcript itself drawn from sample turns, unseen and inert.
    expect(container.querySelector("[data-region][data-bones] [skullet-loading] [data-meeting-turns]")).toBeTruthy();
    await waitFor(() => expect(container.querySelector("[data-canvas-bar] [data-meeting-bar-bone]")).toBeTruthy());
    await act(async () => release());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    expect(container.querySelector("[data-meeting-bar-bone]")).toBeNull();
  });

  it("a recording that would not play says so on the one state line with Retry, never as a red line of its own", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")?.textContent).toContain("The recording did not play"));
    expect(container.querySelector("[data-canvas-state=failed]")!.textContent).toContain("It could not be read");
    expect(container.querySelector("[data-meeting] .text-destructive")).toBeNull();
    // The player keeps its row; Retry reads the copy again.
    expect(container.querySelector("[data-meeting-player]")).toBeTruthy();
    fireEvent.click(within(container.querySelector("[data-canvas-state]") as HTMLElement).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(container.querySelector("[data-canvas-state=failed]")?.textContent).toContain("The recording did not play"));
  });

  it("a turn's minute is a button: the keyboard reaches it and it seeks", async () => {
    const { container } = await seat(sampleMeeting());
    await waitFor(() => expect(container.querySelector("[data-meeting=ready]")).toBeTruthy());
    const minute = screen.getByRole("button", { name: "Go to 16:03" });
    // Round 3, sitting B: its press reaches 2px past the 20px line each way, a 24px target.
    expect(minute.className.split(" ")).toEqual(expect.arrayContaining(["after:absolute", "after:-inset-y-0.5"]));
    fireEvent.click(minute);
    expect(time(container)).toBe("16:03 / 42:10");
  });

  it("a start the host never answered says so in the transcript's place, and Retry asks again", async () => {
    host.refuseStart = true;
    const { container } = await seat(null);
    await waitFor(() => expect(container.querySelector("[data-canvas-failed]")?.textContent).toContain("Couldn't open this meeting"));
    // Council round 12 (the walk): Retry cleared the failure to bones at once. Refused again, the failure stays and
    // Retry comes back to rest, with no bones between.
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(container.querySelector("[data-canvas-failed]")).not.toBeNull();
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(false));
    expect(container.querySelector("[data-canvas-failed]")).not.toBeNull();
    host.refuseStart = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(container.querySelector("[data-meeting=transcribing]")).toBeTruthy());
  });

  it("a meeting that changed while its tab was away is fetched again when it shows", async () => {
    const view = await seat(sampleMeeting({ status: "transcribing", rev: 2, segments: [], progress: { phase: "speakers", done: 0, total: 1 } }));
    await waitFor(() => expect(view.container.querySelector("[data-meeting=transcribing]")).toBeTruthy());
    view.unmount();
    // The push comes while nothing shows the meeting.
    push(sampleMeeting({ rev: 3 }));
    const again = render(
      <CanvasSeat session={{ id: "t1", environmentId: "local" }}>
        <div />
      </CanvasSeat>,
    );
    await waitFor(() => expect(again.container.querySelector("[data-meeting=ready]")).toBeTruthy());
  });
});
