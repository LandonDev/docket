// @vitest-environment jsdom
/**
 * The composer's context meter: nothing without a window; the ring and the
 * percent, muted then amber from 85% (never red); the tokens on hover, or
 * Compacting context with a spinner; the breakdown popover with its categories, its
 * two lists cut at six, a skeleton before the first reading and one line
 * mid-turn; Compact only when the thread can, which runs the handler.
 * CompactNow: the row's Compact past 30%, now when idle, queued mid-turn.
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
}));

import { TooltipProvider, tooltipChunk, warmTooltips } from "../components/ui/tooltip";
import { menuChunk } from "../surfaces/chunks";
import { ContextBreakdown, memoryLabel } from "./ContextBreakdown";
import { CompactNow, ContextMeter } from "./ContextMeter";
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

  it("offers Compact only when the thread can compact; it runs the handler and closes", async () => {
    cache.reading = READING;
    const onCompact = vi.fn();
    render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} onCompact={onCompact} />);
    await act(async () => fireEvent.click(meter()));
    await screen.findByRole("dialog", { name: "Context" });
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
    cleanup();
    render(<ContextMeter sessionId="s" usage={{ used: 84_000, window: 200_000 }} compactable onCompact={onCompact} />);
    await act(async () => fireEvent.click(meter()));
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Compact" })));
    expect(onCompact).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Context" })).toBeNull());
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

  it("says Compacting context while the harness compacts, and draws Compact only with a handler", () => {
    const onCompact = vi.fn();
    const { rerender } = render(<ContextBreakdown reading={READING} compacting />);
    expect(screen.getByText("Compacting context")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
    rerender(<ContextBreakdown reading={READING} onCompact={onCompact} />);
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(onCompact).toHaveBeenCalledOnce();
  });

  it("a reading with no categories (Codex) keeps the head line and Compact", () => {
    const { container } = render(
      <ContextBreakdown reading={{ totalTokens: 9_000, maxTokens: 400_000, percentage: 2 }} onCompact={() => {}} />,
    );
    expect(container.querySelector("[data-context-categories]")).toBeNull();
    expect(screen.getByText("9K of 400K")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compact" })).toBeTruthy();
  });
});

describe("CompactNow", () => {
  const compactNow = () => screen.queryByRole("button", { name: "Compact" });
  const at = (percent: number) => ({ used: percent * 2_000, window: 200_000 });
  const hover = async (el: HTMLElement, text: string) => {
    fireEvent.pointerEnter(el, { pointerType: "mouse" });
    fireEvent.mouseEnter(el);
    fireEvent.mouseMove(el);
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy(), { timeout: 1500 });
  };

  it("is absent at 30% and below, present above, and absent with no usage", () => {
    const onCompact = vi.fn(async () => {});
    expect(COMPACT_OFFER_PERCENT).toBe(30);
    for (const percent of [10, 30]) {
      render(<CompactNow usage={at(percent)} onCompact={onCompact} />);
      expect(compactNow()).toBeNull();
      cleanup();
    }
    render(<CompactNow usage={at(31)} onCompact={onCompact} />);
    expect(compactNow()).toBeTruthy();
    cleanup();
    render(<CompactNow usage={undefined} onCompact={onCompact} />);
    expect(compactNow()).toBeNull();
    cleanup();
    render(<CompactNow usage={{ used: 90_000, window: 0 }} onCompact={onCompact} />);
    expect(compactNow()).toBeNull();
  });

  it("compacts now when idle, says so on hover, and gives way until the harness compacts", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const onCompact = vi.fn(async () => {});
    const view = render(
      <TooltipProvider>
        <CompactNow usage={at(42)} onCompact={onCompact} onQueue={vi.fn(() => true)} />
      </TooltipProvider>,
    );
    expect(compactNow()!.dataset.compactNow).toBe("now");
    await hover(compactNow()!, "Compact the context now");
    await act(async () => fireEvent.click(compactNow()!));
    expect(onCompact).toHaveBeenCalledOnce();
    // Pressed: no second press while the harness has not begun.
    expect(compactNow()).toBeNull();
    view.rerender(
      <TooltipProvider>
        <CompactNow usage={at(42)} busy compacting onCompact={onCompact} />
      </TooltipProvider>,
    );
    expect(compactNow()).toBeNull();
    // Compacted to a level still past 30%: offered again.
    view.rerender(
      <TooltipProvider>
        <CompactNow usage={at(35)} onCompact={onCompact} />
      </TooltipProvider>,
    );
    expect(compactNow()).toBeTruthy();
  });

  it("offers it again when the compact call fails", async () => {
    const onCompact = vi.fn(() => Promise.reject(new Error("harness gone")));
    render(<CompactNow usage={at(50)} onCompact={onCompact} />);
    await act(async () => fireEvent.click(compactNow()!));
    await waitFor(() => expect(compactNow()).toBeTruthy());
  });

  it("queues /compact while a turn runs and says so, never the idle compact", async () => {
    await tooltipChunk.load();
    warmTooltips();
    const onCompact = vi.fn(async () => {});
    const onQueue = vi.fn(() => true);
    const view = render(
      <TooltipProvider>
        <CompactNow usage={at(60)} busy onCompact={onCompact} onQueue={onQueue} />
      </TooltipProvider>,
    );
    expect(compactNow()!.dataset.compactNow).toBe("queue");
    await hover(compactNow()!, "Queues /compact after this turn");
    await act(async () => fireEvent.click(compactNow()!));
    expect(onQueue).toHaveBeenCalledOnce();
    expect(onCompact).not.toHaveBeenCalled();
    // Pressed: no second /compact before the queue says it holds one.
    expect(compactNow()).toBeNull();
    // The queued /compact holds it away, past a new level too; a harness that cannot queue one draws none mid-turn.
    view.rerender(<CompactNow usage={at(61)} busy queued onQueue={onQueue} />);
    expect(compactNow()).toBeNull();
    view.rerender(<CompactNow usage={at(60)} busy onCompact={onCompact} />);
    expect(compactNow()).toBeNull();
  });

  it("offers it again when the queue refuses the /compact", async () => {
    render(<CompactNow usage={at(50)} busy onQueue={() => false} />);
    await act(async () => fireEvent.click(compactNow()!));
    expect(compactNow()).toBeTruthy();
  });

  it("is hidden while the harness compacts, where the meter shows its spinner", () => {
    render(<CompactNow usage={at(80)} compacting onCompact={vi.fn(async () => {})} onQueue={vi.fn(() => true)} />);
    expect(compactNow()).toBeNull();
  });

  it("is absent where the thread cannot compact, and wears the meter's amber", () => {
    render(<CompactNow usage={at(80)} />);
    expect(compactNow()).toBeNull();
    cleanup();
    render(<CompactNow usage={{ used: 190_000, window: 200_000 }} onCompact={vi.fn(async () => {})} />);
    expect(compactNow()!.className).toContain("text-warning");
    cleanup();
    render(<CompactNow usage={at(40)} onCompact={vi.fn(async () => {})} />);
    expect(compactNow()!.className).not.toContain("text-warning");
  });
});
