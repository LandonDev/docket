// @vitest-environment jsdom
/**
 * The agent row: three lines while the agent is live, two settled; the
 * state's glyph leading, the title across line one with the host glyph
 * last, the word only where the heading does not say it, the tally and a
 * time that ticks only while live, the model line last (logo, model,
 * effort, context window) with the role in its tooltip, Open and Stop on
 * hover.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ interrupt: vi.fn(() => Promise.resolve()) }));
vi.mock("../../../lib/tcserver/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/tcserver/commands")>()),
  interrupt: h.interrupt,
}));

import { tooltipChunk, warmTooltips } from "../../../components/ui/tooltip";
import { agentStatus } from "../../../lib/threads/agents";
import { AgentRow, AgentRowView } from "./AgentRow";
import { FLEET_ROWS, fixtureHostGlyph, fixtureMeta } from "./fleetFixture";

const row = (title: string) => FLEET_ROWS.find((r) => r.meta.title === title)!;
const openOf = (container: Element) => container.querySelector<HTMLButtonElement>("[data-row-open]")!;
const tipText = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null;
const hover = (el: Element) => {
  fireEvent.pointerEnter(el);
  fireEvent.mouseEnter(el);
  fireEvent.focus(el);
};

beforeAll(async () => {
  await act(async () => {
    await tooltipChunk.load();
    warmTooltips();
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.interrupt.mockClear();
});

describe("AgentRowView", () => {
  it("carries the provider's mark and the short model, the role first in the row's tooltip", async () => {
    const meta = fixtureMeta("r", { title: "Review the fold", agentType: "reviewer", status: "running", context1m: true });
    const { container } = render(<AgentRowView meta={meta} status={agentStatus(meta)} onOpen={() => {}} />);
    const mark = container.querySelector("[data-model]")!;
    expect(mark.querySelector("img, svg")).not.toBeNull();
    expect(mark.textContent).toBe("Opus 5.5High1M");
    // The mark mounts no tooltip of its own: it takes no pointer, the row's open control does.
    expect(mark.getAttribute("data-slot")).not.toBe("tooltip-trigger");
    hover(openOf(container));
    await waitFor(() => expect(tipText()).toBe("Reviewer, Claude Opus 5.5, high effort, 1M context"), { timeout: 2000 });
  });

  it("names an untitled agent Subagent", () => {
    const meta = fixtureMeta("x", { title: "" });
    const { container } = render(<AgentRowView meta={meta} status={agentStatus(meta)} onOpen={() => {}} />);
    expect(container.querySelector("[data-row-title]")?.textContent).toBe("Subagent");
  });

  it("turns one spinner on a working row and none on any other", () => {
    for (const r of FLEET_ROWS) {
      const { container, unmount } = render(<AgentRowView meta={r.meta} status={r.status} onOpen={() => {}} />);
      const turning = container.querySelectorAll('[data-slot="spinner"][data-turning]').length;
      expect([r.meta.title, turning]).toEqual([r.meta.title, r.status.state === "working" ? 1 : 0]);
      unmount();
    }
  });

  it("draws a done row on two lines, its check and title over the model line and how long it ran", async () => {
    const { meta, status } = row("Find the row sizes");
    const { container } = render(<AgentRowView meta={meta} status={status} heading="Done" onOpen={() => {}} />);
    const el = container.querySelector("[data-agent-row]")!;
    expect(el.className).toContain("py-1");
    expect(el.className).not.toContain("h-7");
    expect(container.querySelector("[data-row-status]")).toBeNull();
    expect(container.querySelector("[data-row-head]")).not.toBeNull();
    expect(container.querySelector("[data-model-line]")).not.toBeNull();
    expect(container.querySelector('[data-row-glyph] [data-state="done"]')).not.toBeNull();
    expect(container.querySelector("[data-row-title]")?.className).toContain("text-muted-foreground");
    const time = container.querySelector("[data-agent-time]")!;
    expect(time.textContent).toBe("1m 14s");
    hover(openOf(container));
    await waitFor(() => expect(tipText()).toMatch(/Finished \d{1,2}:\d\d([ \u202f][AP]M)?$/), { timeout: 2000 });
  });

  it("leaves a waiting row's word to its heading and says the detail in amber", () => {
    const { meta, status } = row("Review the fold");
    const under = render(<AgentRowView meta={meta} status={status} heading="Needs you" onOpen={() => {}} />);
    const line = under.container.querySelector("[data-row-status]")!;
    expect(line.querySelector('[data-slot="status-word"]')).toBeNull();
    expect(line.querySelector('[data-slot="status-detail"]')?.textContent).toBe("Approve rm -rf ios/TempCodeClient/.build");
    expect(line.querySelector('[data-slot="status-mark"]')?.className).toContain("**:data-[slot=status-detail]:text-current");
    under.unmount();
    const alone = render(<AgentRowView meta={meta} status={{ ...status, detail: "" }} heading="Needs you" onOpen={() => {}} />);
    expect(alone.container.querySelector('[data-row-status] [data-slot="status-word"]')?.textContent).toBe("Needs you");
    alone.unmount();
    const bare = render(<AgentRowView meta={meta} status={status} heading={null} onOpen={() => {}} />);
    expect(bare.container.querySelector('[data-row-status] [data-slot="status-word"]')?.textContent).toBe("Needs you");
  });

  it("says Failed in red under Needs you", () => {
    const { meta, status } = row("Port module 10");
    const { container } = render(<AgentRowView meta={meta} status={status} heading="Needs you" onOpen={() => {}} />);
    const mark = container.querySelector('[data-row-status] [data-slot="status-mark"]')!;
    expect(mark.getAttribute("data-state")).toBe("failed");
    expect(mark.className).toContain("text-destructive");
    expect(mark.querySelector('[data-slot="status-word"]')?.textContent).toBe("Failed");
    expect(mark.querySelector('[data-slot="status-detail"]')?.textContent).toBe("Usage cap reached on work");
  });

  it("ends line two with the task tally", () => {
    const { meta, status } = row("Build the shell");
    const { container } = render(<AgentRowView meta={meta} status={status} onOpen={() => {}} />);
    expect(container.querySelector("[data-tally]")?.textContent).toBe("3/7");
    // The tally and the time are one comma run, never two facts apart by space alone (rightpanel-15).
    const facts = container.querySelector("[data-tally]")!.parentElement!;
    expect(facts.hasAttribute("data-row-facts")).toBe(true);
    expect(facts.className).toContain("[&>span:not(:last-child)]:after:content-[',']");
    const none = fixtureMeta("n", { status: "running", tasks: { done: 0, total: 0 } });
    const other = render(<AgentRowView meta={none} status={agentStatus(none)} onOpen={() => {}} />);
    expect(other.container.querySelector("[data-tally]")).toBeNull();
  });

  it("ticks a working row's time and holds a settled one still", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const working = fixtureMeta("w", { status: "running", busySince: Date.now() - 10_000 });
    const done = fixtureMeta("d", { status: "idle", createdAt: 1_799_999_000_000, lastEventAt: 1_799_999_030_000 });
    const live = render(<AgentRowView meta={working} status={agentStatus(working)} onOpen={() => {}} />);
    const still = render(<AgentRowView meta={done} status={agentStatus(done)} onOpen={() => {}} />);
    const liveTime = () => live.container.querySelector("[data-agent-time]")?.textContent;
    const stillTime = () => still.container.querySelector("[data-agent-time]")?.textContent;
    expect(liveTime()).toBe("10s");
    expect(stillTime()).toBe("30s");
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(liveTime()).toBe("13s");
    expect(stillTime()).toBe("30s");
  });

  it("draws the host glyph only from its prop", () => {
    const meta = fixtureMeta("far", { title: "Far", environmentId: "env_box" });
    const none = render(<AgentRowView meta={meta} status={agentStatus(meta)} onOpen={() => {}} />);
    expect(none.container.querySelector("[data-host-glyph]")).toBeNull();
    none.unmount();
    const two = render(<AgentRowView meta={meta} status={agentStatus(meta)} hostGlyph={fixtureHostGlyph} onOpen={() => {}} />);
    expect(two.container.querySelector("[data-host-glyph]")?.getAttribute("aria-label")).toBe("The box");
  });

  it("offers Open on every row and Stop only while a turn runs, neither opening the detail", () => {
    const onOpen = vi.fn();
    const onOpenSession = vi.fn();
    const onStop = vi.fn();
    const { meta, status } = row("Build the shell");
    const live = render(<AgentRowView meta={meta} status={status} onOpen={onOpen} onOpenSession={onOpenSession} onStop={onStop} />);
    fireEvent.click(live.getByRole("button", { name: "Open" }));
    fireEvent.click(live.getByRole("button", { name: "Stop" }));
    expect(onOpenSession).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    live.unmount();
    const done = row("Port module 4");
    const settled = render(<AgentRowView meta={done.meta} status={done.status} onOpen={onOpen} onOpenSession={onOpenSession} onStop={onStop} />);
    expect(settled.getByRole("button", { name: "Open" })).toBeTruthy();
    expect(settled.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("is a container with its open control laid over it: a native button for click, Enter and Space, pressing the row to /12", () => {
    const onOpen = vi.fn();
    const { meta, status } = row("Build the shell");
    const { container, rerender } = render(<AgentRowView meta={meta} status={status} onOpen={onOpen} onOpenSession={() => {}} onStop={() => {}} />);
    const el = container.querySelector<HTMLElement>("[data-agent-row]")!;
    const open = openOf(container);
    expect(el.getAttribute("role")).toBeNull();
    expect(el.hasAttribute("tabindex")).toBe(false);
    expect(open.tagName).toBe("BUTTON");
    expect(open.getAttribute("type")).toBe("button");
    expect(open.className.split(/\s+/)).toEqual(expect.arrayContaining(["absolute", "inset-0"]));
    expect(el.className).toContain("hover:bg-foreground/5");
    expect(el.className).toContain("has-[>[data-row-open]:active]:bg-foreground/12");
    // Open and Stop are the row's own buttons, beside its open control, never inside it.
    for (const name of ["Open", "Stop"]) expect(open.contains(screen.getByRole("button", { name }))).toBe(false);
    // What the row shows takes no pointer, so a click anywhere on it reaches the open control.
    for (const part of ["[data-row-head]", "[data-row-status]", "[data-model-line]"]) expect(el.querySelector(part)!.className).toContain("pointer-events-none");
    expect(open.hasAttribute("aria-current")).toBe(false);
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    rerender(<AgentRowView meta={meta} status={status} selected onOpen={onOpen} />);
    expect(openOf(container).getAttribute("aria-current")).toBe("true");
  });

  it("is named by its title, state, tally, time, role and model", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const meta = fixtureMeta("n", {
      title: "Build the shell",
      status: "running",
      activity: "Editing HomeView.swift",
      busySince: Date.now() - 151_000,
      tasks: { done: 3, total: 7 },
    });
    render(<AgentRowView meta={meta} status={agentStatus(meta)} onOpen={() => {}} />);
    expect(
      screen.getByRole("button", {
        name: "Build the shell, Working: Editing HomeView.swift, 3 of 7 tasks, 2m 31s, Implementer, Claude Opus 5.5, high effort, 200k context",
      }),
    ).toBeTruthy();
  });

  it("indents a descendant 16px a level", () => {
    const { meta, status } = row("Port module 4");
    const { container } = render(<AgentRowView meta={meta} status={status} depth={2} onOpen={() => {}} />);
    expect(container.querySelector("[data-agent-row]")!.className).toContain("ms-8");
  });
});

describe("AgentRow", () => {
  it("stops the agent and what it started through the host, never the thread above it", () => {
    const { meta } = row("Build the shell");
    const { getByRole } = render(<AgentRow agent={meta} onOpen={() => {}} />);
    fireEvent.click(getByRole("button", { name: "Stop" }));
    expect(h.interrupt).toHaveBeenCalledWith("ios-orch-a1", { subtree: true });
  });

  // A Work subagent opens in its thread's chat place by its row's press: no Open of a tab of its own beside it.
  it("offers Open for a code subagent and none for a Work subagent", () => {
    const { meta } = row("Build the shell");
    const code = render(<AgentRow agent={meta} onOpen={() => {}} onOpenSession={() => {}} />);
    expect(code.queryByRole("button", { name: "Open" })).toBeTruthy();
    cleanup();
    const work = render(<AgentRow agent={{ ...meta, scope: "work" }} onOpen={() => {}} onOpenSession={() => {}} />);
    expect(work.queryByRole("button", { name: "Open" })).toBeNull();
  });

  // D5: a key that may only read is offered no Stop, as every other Stop.
  it("draws no Stop for a key that may only read", async () => {
    const { registry } = await import("../../../lib/connection");
    const status = vi.spyOn(registry, "statusOf").mockReturnValue({ transport: "open", lastHello: { environmentId: "x", contract: 3, caps: ["read"], key: { id: "k", name: "Laptop" } } } as never);
    const { meta } = row("Build the shell");
    const { queryByRole } = render(<AgentRow agent={meta} onOpen={() => {}} />);
    expect(queryByRole("button", { name: "Stop" })).toBeNull();
    status.mockRestore();
  });
});
