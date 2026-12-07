import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A board row's Pause, Resume and Start now say a refusal, never swallow it. */

const h = vi.hoisted(() => ({ actionFailed: vi.fn(), pause: vi.fn(), resume: vi.fn(), startNow: vi.fn() }));
vi.mock("../../../lib/threadActionToast", () => ({ actionFailed: h.actionFailed }));
vi.mock("../../../lib/tcserver/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/tcserver/commands")>()),
  pause: h.pause,
  resume: h.resume,
  startNow: h.startNow,
}));

import { sessionStore } from "../../../lib/tcserver/store";
import { FakeMetaLink } from "../../../test/fakeMetaLink";
import { MasterRow } from "./MasterRow";
import { standInMeta, type BoardRowRef } from "./useMasterModel";

const menu = { rowsFor: () => null, onPick: () => {}, onOpenChange: () => {} };
const ref = (fallback: BoardRowRef["fallback"]): BoardRowRef => ({
  key: fallback!.id,
  id: fallback!.id,
  planId: null,
  group: "working",
  wait: null,
  at: 0,
  until: 0,
  environmentId: fallback!.environmentId,
  fallback,
  override: null,
});

describe("a board row's state verb", () => {
  beforeEach(async () => {
    sessionStore.reset();
    sessionStore.attach(new FakeMetaLink());
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    sessionStore.reset();
    vi.clearAllMocks();
  });

  for (const [status, label, verb, command] of [
    ["running", "Pause", "pause it", "pause"],
    ["paused", "Continue", "continue it", "resume"],
    ["stopped", "Resume", "resume it", "resume"],
    ["queued", "Start now", "start it now", "startNow"],
  ] as const) {
    it(`a refused ${label} toasts "Couldn't ${verb}" with the thread and the host's reason`, async () => {
      const refusal = new Error("this thread is moving to another host");
      h[command].mockRejectedValueOnce(refusal);
      const meta = standInMeta({ sessionId: "c1", environmentId: "local", title: "Home screen", status, provider: "claude", model: "claude-opus-5-5" }, "m");
      render(<MasterRow rowRef={ref(meta)} landed={false} host={null} onOpen={() => {}} menu={menu} />);
      fireEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(() => expect(h.actionFailed).toHaveBeenCalledWith(verb, "Home screen", refusal));
    });
  }
});

describe("a Needs you row's one-press fix", () => {
  beforeEach(async () => {
    sessionStore.reset();
    sessionStore.attach(new FakeMetaLink());
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    sessionStore.reset();
    vi.clearAllMocks();
  });

  it("shows Resume at rest on a stopped thread, as a word, and not again among the hover actions", async () => {
    h.resume.mockResolvedValueOnce(undefined);
    const onOpen = vi.fn();
    const meta = standInMeta({ sessionId: "c1", environmentId: "local", title: "Home screen", status: "stopped", provider: "claude", model: "claude-opus-5-5" }, "m");
    const { container } = render(<MasterRow masterId="m" rowRef={{ ...ref(meta), group: "needs" }} landed={false} host={null} onOpen={onOpen} menu={menu} />);
    const fix = container.querySelector("[data-fix]") as HTMLButtonElement;
    expect(fix.textContent).toBe("Resume");
    // 20px in the 16px line, so the row keeps its 48px.
    expect(fix.className.split(/\s+/)).toEqual(expect.arrayContaining(["h-5", "-my-0.5"]));
    expect(container.querySelectorAll("[data-actions] button[aria-label='Resume']")).toHaveLength(0);
    fireEvent.click(fix);
    await waitFor(() => expect(h.resume).toHaveBeenCalledWith("c1"));
    // The press is the button's: the thread does not open.
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("holds its fix busy while the request is out: disabled and aria-busy, a second press sends nothing, then ready again", async () => {
    let settle: () => void = () => {};
    h.resume.mockImplementationOnce(() => new Promise<void>((resolve) => (settle = resolve)));
    const meta = standInMeta({ sessionId: "c1", environmentId: "local", title: "Home screen", status: "paused", provider: "claude", model: "claude-opus-5-5" }, "m");
    const { container } = render(<MasterRow masterId="m" rowRef={{ ...ref(meta), group: "needs" }} landed={false} host={null} onOpen={() => {}} menu={menu} />);
    const fix = () => container.querySelector("[data-fix]") as HTMLButtonElement;
    expect(fix().textContent).toBe("Continue");
    expect(fix().disabled).toBe(false);
    fireEvent.click(fix());
    await waitFor(() => expect(fix().getAttribute("aria-busy")).toBe("true"));
    expect(fix().disabled).toBe(true);
    fireEvent.click(fix());
    expect(h.resume).toHaveBeenCalledTimes(1);
    settle();
    await waitFor(() => expect(fix().hasAttribute("aria-busy")).toBe(false));
    expect(fix().disabled).toBe(false);
    expect(h.actionFailed).not.toHaveBeenCalled();
  });

  it("shows none on a question: only his answer clears it", () => {
    const meta = standInMeta({ sessionId: "c1", environmentId: "local", title: "Home screen", status: "waiting", provider: "claude", model: "claude-opus-5-5" }, "m");
    const { container } = render(<MasterRow masterId="m" rowRef={{ ...ref(meta), group: "needs" }} landed={false} host={null} onOpen={() => {}} menu={menu} />);
    expect(container.querySelector("[data-fix]")).toBeNull();
  });
});

// boards-03, -04 (D5): a row whose host is away, or whose key may not, keeps Message alone; it reads muted by role.
describe("a board row the host would refuse", () => {
  beforeEach(async () => {
    sessionStore.reset();
    sessionStore.attach(new FakeMetaLink());
    await sessionStore.ready();
  });
  afterEach(() => {
    cleanup();
    sessionStore.reset();
    vi.restoreAllMocks();
  });
  const meta = () => standInMeta({ sessionId: "c1", environmentId: "local", title: "Home screen", status: "running", provider: "claude", model: "claude-opus-5-5" }, "m");

  it("keeps Message alone while its host is away, and dims the title by role, never the row by opacity", () => {
    const { container } = render(<MasterRow rowRef={ref(meta())} landed={false} host={{ id: "local", name: "The box", offline: true } as never} onOpen={() => {}} menu={menu} />);
    expect(screen.getByRole("button", { name: "Message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
    expect((container.firstElementChild as HTMLElement).className).not.toContain("opacity-50");
    expect(container.querySelector("[data-row-title]")!.className).toContain("text-muted-foreground");
  });

  it("keeps Message alone for a key that may only read", async () => {
    const { registry } = await import("../../../lib/connection");
    vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { environmentId: "local", contract: 3, caps: ["read"], key: { id: "k", name: "Laptop" } } } as never);
    render(<MasterRow rowRef={ref(meta())} landed={false} host={null} onOpen={() => {}} menu={menu} />);
    expect(screen.getByRole("button", { name: "Message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });
});
