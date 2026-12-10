// @vitest-environment jsdom
/**
 * The composer's context meter: nothing without a window; the ring and the
 * percent, muted then amber from 85% (never red); the tokens on hover, or
 * Compacting context with a spinner; the breakdown popover with its categories, its
 * two lists cut at six, a skeleton before the first reading and one line
 * mid-turn; Compact only when the thread can, which runs the handler.
 * CompactNow: the row's Compact past 30%: Compact at rest, Queue compact mid-turn, Compact queued (a press cancels).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContextReading } from "../lib/contextCache";

const cache = vi.hoisted(() => ({ reading: null as ContextReading | null, live: [] as boolean[] }));
vi.mock("../lib/contextCache", () => ({
  useContextReading: (_id: string, live: boolean) => {
    cache.live.push(live);
    return cache.reading;
  },
  useContextRead: () => ({ read: null, retry: async () => {} }),
}));

import { TooltipProvider, tooltipChunk, warmTooltips } from "../components/ui/tooltip";
import { menuChunk } from "../surfaces/chunks";
import { ContextBreakdown, memoryLabel } from "./ContextBreakdown";
import { CompactNow, ContextMeter, type CompactOffer } from "./ContextMeter";
import { COMPACT_OFFER_PERCENT } from "../lib/contextUsage";
import { warmMenus } from "./menuRows";

afterEach(() => {
  cleanup();
  cache.reading = null;
  cache.live = [];
});

const meter = () => screen.getByRole("button", { name: /^Context/ });

const READING: ContextReading = {
  totalTokens: 84_000,
  maxTokens: 200_000,
  percentage: 42,
  categories: [
    { name: "Messages", tokens: 52_000, color: "#ff0000" },
    { name: "System prompt", tokens: 3_100, color: "#00ff00" },
    { name: "Free space", tokens: 0 },
    { name: "System tools", tokens: 14_800 },
  ],
  memoryFiles: Array.from({ length: 8 }, (_, i) => ({ path: `/repo/pkg${i}/CLAUDE.md`, tokens: (i + 1) * 100 })),
  mcpTools: [
    { name: "mcp__linear__list_issues", server: "linear", tokens: 900 },
    { name: "mcp__linear__get_issue", server: "linear", tokens: 600 },
  ],
};

describe("memoryLabel", () => {
  it("names a memory file and where it applies, never its path", () => {
    expect(memoryLabel("/srv/agents/home/.claude/CLAUDE.md")).toBe("CLAUDE.md, user");
    expect(memoryLabel("/Users/me/.codex/AGENTS.md")).toBe("AGENTS.md, user");
    expect(memoryLabel("/srv/agents/work/temp-code/CLAUDE.md")).toBe("CLAUDE.md, temp-code");
    expect(memoryLabel("/srv/agents/work/temp-code/docs/CLAUDE.md")).toBe("CLAUDE.md, docs");
    expect(memoryLabel("C:\\Users\\me\\.claude\\CLAUDE.md")).toBe("CLAUDE.md, user");
  });
});

describe("ContextMeter", () => {
  it("draws nothing until the harness has reported a window", () => {
    const { container } = render(<ContextMeter sessionId="s" />);
    expect(container.innerHTML).toBe("");
    render(<ContextMeter sessionId="s" usage={{ used: 84_000 }} />);
    expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
  });

  it("draws the ring and the percent, muted below 85%", () => {
    render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} />);
    expect(meter().textContent).toBe("42%");
    expect(meter().querySelector("[data-context-ring]")).toBeTruthy();
    expect(meter().dataset.tone).toBe("muted");
    expect(meter().className).toContain("text-muted-foreground");
  });

  it("turns amber as it nears the compaction point, and never red", () => {
    for (const used of [142_000, 170_000, 199_000, 400_000]) {
      render(<ContextMeter sessionId="s" usage={{ used, window: 200_000 }} />);
      expect(meter().dataset.tone).toBe("warning");
      expect(meter().className).toContain("text-warning");
      expect(meter().className).not.toMatch(/text-(destructive|danger)/);
      cleanup();
    }
    render(<ContextMeter sessionId="s" usage={{ used: 140_000, window: 200_000 }} />);
    expect(meter().dataset.tone).toBe("muted");
  });

  it("keeps a plain fill on an Antigravity thread, which nothing compacts by itself", () => {
    render(<ContextMeter sessionId="s" harness="antigravity" usage={{ used: 1_000_000, window: 1_048_576 }} />);
    expect(meter().dataset.tone).toBe("muted");
    expect(meter().className).toContain("text-muted-foreground");
  });

  it("says the tokens on hover, and Compacting context with a spinner while the harness compacts", async () => {
    // Warm, as after the first hover: a cold trigger swaps for the menu chunk's.
    await tooltipChunk.load();
    warmTooltips();
    await menuChunk.load();
    warmMenus();
    const hover = async (text: string) => {
      fireEvent.pointerEnter(meter(), { pointerType: "mouse" });
      fireEvent.mouseEnter(meter());
      fireEvent.mouseMove(meter());
      await waitFor(() => expect(screen.getByText(text)).toBeTruthy(), { timeout: 1500 });
    };
    // In the composer the meter sits under the bar's TooltipProvider.
    render(
      <TooltipProvider>
        <ContextMeter sessionId="s" usage={{ used: 124_000, window: 200_000 }} />
      </TooltipProvider>,
    );
    await hover("124K of 200K tokens");
    cleanup();
    render(
      <TooltipProvider>
        <ContextMeter sessionId="s" usage={{ used: 124_000, window: 200_000 }} compacting />
      </TooltipProvider>,
    );
    expect(meter().querySelector("[data-context-ring]")).toBeNull();
    expect(within(meter()).getByRole("status", { name: "Compacting context" })).toBeTruthy();
    await hover("Compacting context");
  });

  it("says the tokens of the window on a Work row, and when the thread last compacted on hover", async () => {
    await tooltipChunk.load();
    warmTooltips();
    render(
      <TooltipProvider>
        <ContextMeter sessionId="s" usage={{ used: 312_000, window: 1_000_000 }} tokens compactedAt={Date.now() - 12 * 60_000} />
      </TooltipProvider>,
    );
    expect(meter().textContent).toBe("312K of 1M");
    fireEvent.pointerEnter(meter(), { pointerType: "mouse" });
    fireEvent.mouseEnter(meter());
    fireEvent.mouseMove(meter());
    await waitFor(() => expect(screen.getByText("312K of 1M tokens, compacted 12m ago")).toBeTruthy(), { timeout: 1500 });
  });

  it("compacting swaps the glyph through SwapIcon, in the ring's 14px box", () => {
    const { rerender } = render(<ContextMeter sessionId="s" usage={{ used: 124_000, window: 200_000 }} />);
    expect(meter().querySelector('[data-swap="ring"] [data-context-ring]')).not.toBeNull();
    rerender(<ContextMeter sessionId="s" usage={{ used: 124_000, window: 200_000 }} compacting />);
    expect(meter().querySelector('[data-swap="compacting"] [role=status]')).not.toBeNull();
    expect(meter().querySelector("[data-swap]")!.parentElement!.className.split(" ")).toContain("size-3.5");
  });

  it("opens the breakdown on click and polls only while it is open and the turn has settled", async () => {
    cache.reading = READING;
    const { rerender } = render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} />);
    expect(cache.live.at(-1)).toBe(false);
    await act(async () => fireEvent.click(meter()));
    const popover = await screen.findByRole("dialog", { name: "Context" });
    expect(within(popover).getByText("84K of 200K")).toBeTruthy();
    expect(cache.live.at(-1)).toBe(true);
    rerender(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} busy />);
    expect(cache.live.at(-1)).toBe(false);
  });

  it("offers the Compact on offer in the row's words; a press runs it and closes", async () => {
    cache.reading = READING;
    const press = vi.fn(() => true);
    render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} />);
    await act(async () => fireEvent.click(meter()));
    await screen.findByRole("dialog", { name: "Context" });
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
    cleanup();
    for (const [state, name] of [["now", "Compact"], ["queue", "Queue compact"], ["queued", "Cancel"]] as const) {
      render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} busy={state !== "now"} compact={{ state, press }} />);
      await act(async () => fireEvent.click(meter()));
      if (state === "queued") expect(await screen.findByText("Compact queued")).toBeTruthy();
      await act(async () => fireEvent.click(await screen.findByRole("button", { name })));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Context" })).toBeNull());
      cleanup();
    }
    expect(press).toHaveBeenCalledTimes(3);
  });
});

describe("ContextBreakdown", () => {
  it("heads with the live total, lists the categories largest first and drops the empty ones", () => {
    const { container } = render(<ContextBreakdown reading={READING} usage={{ used: 90_000, window: 200_000 }} />);
    expect(screen.getByText("90K of 200K")).toBeTruthy();
    const rows = [...container.querySelectorAll("[data-context-categories] > div")].map((row) => row.textContent);
    expect(rows).toEqual(["Messages52K", "System tools15K", "System prompt3.1K"]);
    // The harness's own colours never paint: tokens and colour that means something only.
    for (const el of container.querySelectorAll<HTMLElement>("*")) expect(el.style.backgroundColor).toBe("");
  });

  it("a first read that did not answer says so with Retry, never bones that wait for nothing", async () => {
    const onRetry = vi.fn(async () => {});
    const { container } = render(<ContextBreakdown reading={null} read="failed" onRetry={onRetry} usage={{ used: 90_000, window: 200_000 }} />);
    expect(container.querySelector("[data-context-loading]")).toBeNull();
    expect(container.querySelector("[data-context-failed] [role=alert]")?.textContent).toBe("Couldn't load the breakdown");
    // The live total still heads it.
    expect(screen.getByText("90K of 200K")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("a refresh that failed keeps the last breakdown and says so under it; a host with no breakdown says that in the rows' place", () => {
    const kept = render(<ContextBreakdown reading={READING} read="failed" onRetry={async () => {}} />);
    expect(kept.container.querySelectorAll("[data-context-categories] > div").length).toBeGreaterThan(0);
    expect(kept.container.querySelector("[data-context-failed]")).toBeTruthy();
    kept.unmount();
    const none = render(<ContextBreakdown reading={null} read="none" usage={{ used: 90_000, window: 200_000 }} />);
    expect(none.container.querySelector("[data-context-none]")?.textContent).toBe("No breakdown for this thread yet");
    expect(none.container.querySelector("[data-context-loading]")).toBeNull();
    expect(none.container.querySelector("[data-context-failed]")).toBeNull();
    none.unmount();
    // Mid-turn the line is the turn's own, whatever the last read said.
    const busy = render(<ContextBreakdown reading={null} read="failed" busy />);
    expect(busy.container.textContent).toContain("Breakdown after this turn");
    expect(busy.container.querySelector("[data-context-failed]")).toBeNull();
  });

  it("cuts each list at six rows, largest first, with +N more", () => {
    const { container } = render(<ContextBreakdown reading={READING} />);
    // No category names these lists here, so each stands on its own with its total.
    const memory = container.querySelector('[data-context-list="Memory files"]')!;
    expect(memory.firstElementChild?.textContent).toBe("Memory files3.6K");
    const rows = (title: string) =>
      [...container.querySelector(`[data-context-rows="${title}"]`)!.children].map((row) => row.textContent);
    expect(rows("Memory files")).toEqual([
      "CLAUDE.md, pkg7800",
      "CLAUDE.md, pkg6700",
      "CLAUDE.md, pkg5600",
      "CLAUDE.md, pkg4500",
      "CLAUDE.md, pkg3400",
      "CLAUDE.md, pkg2300",
      "+2 more",
    ]);
    expect(rows("MCP tools")).toEqual(["linear/list_issues900", "linear/get_issue600"]);
    // One face for both lists (council 5 F4.2): a memory file and a tool are names in the sans, never mono.
    for (const title of ["Memory files", "MCP tools"]) {
      const first = container.querySelector(`[data-context-rows="${title}"]`)!.firstElementChild!.querySelector("span")!;
      expect(first.className, title).not.toContain("font-mono");
    }
    expect(container.textContent).not.toContain("/repo/");
  });

  it("puts a list under the category it details, so its total is said once", () => {
    const named: ContextReading = {
      ...READING,
      categories: [...READING.categories!, { name: "Memory files", tokens: 3_600 }, { name: "MCP tools", tokens: 1_500 }],
    };
    const { container } = render(<ContextBreakdown reading={named} />);
    expect(container.querySelector("[data-context-list]")).toBeNull();
    const memory = container.querySelector('[data-context-category="Memory files"]')!;
    expect(memory.querySelector('[data-context-rows="Memory files"]')?.children).toHaveLength(7);
    expect(container.textContent!.match(/3\.6K/g)).toHaveLength(1);
    expect(container.querySelector('[data-context-category="MCP tools"] [data-context-rows="MCP tools"]')).toBeTruthy();
  });

  it("holds category rows drawn from a sample in bones until the first reading, and says one line mid-turn without one", () => {
    const { container } = render(<ContextBreakdown reading={null} usage={{ used: 1_000, window: 200_000 }} />);
    const wait = container.querySelector<HTMLElement>("[data-region][data-bones] [skullet-loading] [data-context-loading]")!;
    expect([...wait.querySelectorAll("[data-context-category]")].map((row) => row.getAttribute("data-context-category"))).toEqual(["Messages", "System tools", "System prompt"]);
    expect(wait.querySelector("[data-context-rows]")).toBeNull();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    // The reading lands in the same region, its rows where the sample's stood.
    cleanup();
    const { container: landed } = render(<ContextBreakdown reading={READING} />);
    expect(landed.querySelector("[data-region]:not([data-bones]) [data-context-categories]")).toBeTruthy();
    cleanup();
    render(<ContextBreakdown reading={null} usage={{ used: 1_000, window: 200_000 }} busy />);
    expect(screen.getByText("Breakdown after this turn")).toBeTruthy();
    expect(document.querySelector("[data-context-loading]")).toBeNull();
  });

  it("says Compacting context while the harness compacts, and draws Compact only with one on offer", () => {
    const onPress = vi.fn();
    const { rerender } = render(<ContextBreakdown reading={READING} compacting />);
    expect(screen.getByText("Compacting context")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
    rerender(<ContextBreakdown reading={READING} compact={{ state: "now", onPress }} />);
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("a reading with no categories (Codex) keeps the head line and Compact", () => {
    const { container } = render(
      <ContextBreakdown reading={{ totalTokens: 9_000, maxTokens: 400_000, percentage: 2 }} compact={{ state: "now", onPress: () => {} }} />,
    );
    expect(container.querySelector("[data-context-categories]")).toBeNull();
    expect(screen.getByText("9K of 400K")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compact" })).toBeTruthy();
  });
});

describe("CompactNow", () => {
  const button = () => document.querySelector<HTMLButtonElement>("[data-compact-now]");
  const at = (percent: number) => ({ used: percent * 2_000, window: 200_000 });
  const now = (press: CompactOffer["press"] = vi.fn(async () => {})): CompactOffer => ({ state: "now", press });
  const hover = async (el: HTMLElement, text: string) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy(), { timeout: 1500 });
  };
  const tipped = (ui: React.ReactElement) => <TooltipProvider>{ui}</TooltipProvider>;

  it("is absent at 30% and below, present above, and absent with no usage or nothing on offer", () => {
    expect(COMPACT_OFFER_PERCENT).toBe(30);
    for (const percent of [10, 30]) {
      render(<CompactNow usage={at(percent)} offer={now()} />);
      expect(button()).toBeNull();
      cleanup();
    }
    render(<CompactNow usage={at(31)} offer={now()} />);
    expect(button()).toBeTruthy();
    cleanup();
    render(<CompactNow usage={undefined} offer={now()} />);
    expect(button()).toBeNull();
    cleanup();
    render(<CompactNow usage={{ used: 90_000, window: 0 }} offer={now()} />);
    expect(button()).toBeNull();
    cleanup();
    render(<CompactNow usage={at(80)} offer={null} />);
    expect(button()).toBeNull();
  });

  it("at rest reads Compact, compacts now, and gives way until the harness compacts", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const press = vi.fn(async () => {});
    const view = render(tipped(<CompactNow usage={at(42)} offer={now(press)} />));
    expect(button()!.textContent).toBe("Compact");
    expect(button()!.dataset.compactNow).toBe("now");
    await hover(button()!, "Compact the context now");
    await act(async () => fireEvent.click(button()!));
    expect(press).toHaveBeenCalledOnce();
    expect(button()).toBeNull();
    view.rerender(tipped(<CompactNow usage={at(42)} compacting offer={now(press)} />));
    expect(button()).toBeNull();
    // Compacted to a level still past 30%: offered again.
    view.rerender(tipped(<CompactNow usage={at(35)} offer={now(press)} />));
    expect(button()).toBeTruthy();
  });

  it("offers it again when the compact call fails", async () => {
    render(<CompactNow usage={at(50)} offer={now(() => Promise.reject(new Error("harness gone")))} />);
    await act(async () => fireEvent.click(button()!));
    await waitFor(() => expect(button()).toBeTruthy());
  });

  it("mid-turn reads Queue compact and queues on a press; queued it reads Compact queued, held until the host has it, then a press cancels it", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const queue = vi.fn(() => true);
    const view = render(tipped(<CompactNow usage={at(60)} offer={{ state: "queue", press: queue }} />));
    expect(button()!.textContent).toBe("Queue compact");
    await hover(button()!, "Compacts once this turn ends");
    await act(async () => fireEvent.click(button()!));
    expect(queue).toHaveBeenCalledOnce();
    // Taken, not yet the host's: it says so, and there is nothing to take back yet.
    view.rerender(tipped(<CompactNow usage={at(60)} offer={{ state: "queued", pending: true, press: queue }} />));
    expect(button()!.textContent).toBe("Compact queued");
    expect(button()!.disabled).toBe(true);
    // The queue holds it: a press takes it back.
    const cancel = vi.fn(() => true);
    view.rerender(tipped(<CompactNow usage={at(61)} offer={{ state: "queued", press: cancel }} />));
    expect(button()!.textContent).toBe("Compact queued");
    expect(button()!.disabled).toBe(false);
    await hover(button()!, "Cancel the queued compact");
    await act(async () => fireEvent.click(button()!));
    expect(cancel).toHaveBeenCalledOnce();
    view.rerender(tipped(<CompactNow usage={at(61)} offer={{ state: "queue", press: queue }} />));
    expect(button()!.textContent).toBe("Queue compact");
  });

  it("is hidden while the harness compacts, where the meter shows its spinner", () => {
    render(<CompactNow usage={at(80)} compacting offer={{ state: "queued", press: () => true }} />);
    expect(button()).toBeNull();
  });

  it("wears the meter's amber, muted before it", () => {
    render(<CompactNow usage={{ used: 190_000, window: 200_000 }} offer={now()} />);
    expect(button()!.className).toContain("text-warning");
    cleanup();
    render(<CompactNow usage={at(40)} offer={now()} />);
    expect(button()!.className).not.toContain("text-warning");
  });
});
