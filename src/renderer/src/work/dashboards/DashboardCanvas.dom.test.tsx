// @vitest-environment jsdom
/**
 * The dashboard kind in the real canvas pane, with a host that keeps one
 * page's view: figures on one row, the chart, a flat table, "as of" once in
 * the bar, a figure opening where it came from, a proposed block stepped
 * from the bar, the stale page, an empty one and a read that failed.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardView, DashFrom } from "@shared/contract-work-dashboards";
import type { CanvasItem } from "@shared/work";
import { openMenus } from "../../chrome/menuRows";
import { tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { defineChunk } from "../../lib/lazyChunk";
import { CANVAS } from "../canvas/registry";
import { canvasItem, fakeHost } from "../canvas/testkit";
import type { CanvasBodyProps, CanvasKindDef } from "../canvas/kind";
import type { DashHost } from "./host";
import { axis, isTimeSeries, signedAxis } from "./DashboardCanvas";

const host = vi.hoisted(() => ({
  current: null as ReturnType<typeof import("../canvas/testkit").fakeHost> | null,
  pushes: new Set<(push: never) => void>(),
  opens: new Set<() => void>(),
}));
vi.mock("../../lib/connection", async (original) => {
  const link = {
    environmentId: "local",
    connected: true,
    request: (method: string, params?: Record<string, unknown>) => host.current!.link.request(method, params),
    onPush: (listener: (push: never) => void) => (host.pushes.add(listener), () => host.pushes.delete(listener)),
    onOpen: (listener: () => void) => (host.opens.add(listener), () => host.opens.delete(listener)),
    onClose: () => () => undefined,
  };
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf: () => link, onLink: (listener: (l: typeof link, event: string) => void) => (listener(link, "added"), () => undefined) } };
});
import { CanvasSeat } from "../canvas/CanvasSeat";
import { resetCanvasStore } from "../canvas/store";

const SHEET = { at: "lifeos", table: "sheets", id: "s1" } as const;
const from = (range: string, counts: string): DashFrom => ({ sheet: SHEET, sheetTitle: "Invoices 2026", range, counts });

function page(over: Partial<DashboardView> = {}): DashboardView {
  return {
    itemId: "",
    rev: 1,
    title: "Unify receivables",
    asOf: new Date(2026, 10, 19, 7, 4).getTime(),
    stale: false,
    failed: null,
    blocks: [
      {
        id: "b1",
        kind: "figures",
        figures: [
          { id: "f1", label: "Outstanding", sub: "4 invoices", format: "money", from: { ...from("Invoices!E2:E48", "Amount, summed where Status is not Paid"), agg: "sum" }, value: "$7,420" },
          { id: "f2", label: "Overdue", sub: "$6,170", format: "number", from: { ...from("Invoices!F2:F48", "Invoices whose Status is Overdue"), agg: "count" }, value: "3" },
          { id: "f3", label: "Balance", format: "text", from: { service: "Stripe", counts: "Balance on the account" }, value: "$2,180" },
        ],
      },
      { id: "b2", kind: "chart", title: "Paid by month", format: "money", from: { ...from("Invoices!B2:B7", "Paid each month"), labels: "Invoices!A2:A7" }, bars: [{ label: "Oct", value: 10400 }, { label: "Nov", value: 12300 }] },
      { id: "b3", kind: "table", title: "Overdue invoices", from: from("Invoices!A1:C4", "Overdue invoices"), head: ["Invoice", "Client", "Amount"], rows: [["1042", "Rivera Dental", "1,850"]], numeric: [false, false, true] },
    ],
    ...over,
  };
}

function fakeDashHost(start: DashboardView) {
  let v = start;
  return {
    open: vi.fn(async () => v),
    refresh: vi.fn(async () => (v = { ...v, stale: false, asOf: v.asOf! + 60_000 })),
    review: vi.fn(async (which: { ids: string[] } | "all", verdict: "accept" | "reject") => {
      v = { ...v, blocks: v.blocks.flatMap((b) => (b.proposed && (which === "all" || which.ids.includes(b.id)) ? (verdict === "accept" ? [{ ...b, proposed: undefined }] : []) : [b])) };
      return v;
    }),
    openSheet: vi.fn(async () => undefined),
    watch: () => () => undefined,
  } satisfies DashHost;
}

let dashHost: ReturnType<typeof fakeDashHost>;
let item: CanvasItem;
let n = 0;
function kinds(): Record<string, CanvasKindDef> {
  const module = import("./DashboardCanvas").then((m) => ({
    Body: (props: CanvasBodyProps) => <m.Body {...(props as CanvasBodyProps<undefined>)} host={dashHost} />,
    Bar: (props: CanvasBodyProps) => <m.Bar {...(props as CanvasBodyProps<undefined>)} host={dashHost} />,
  }));
  return { ...CANVAS, dashboard: { ...CANVAS.dashboard, chunk: defineChunk(`test-dash-${Math.random()}`, () => module) } };
}
function open(start: DashboardView) {
  item = canvasItem(`dash${++n}`, { kind: "dashboard", title: "Unify receivables", source: { at: "thread" } });
  dashHost = fakeDashHost({ ...start, itemId: item.id });
  host.current = fakeHost([item], host as never);
  return render(
    <CanvasSeat session={{ id: "t1", environmentId: "local" }} kinds={kinds() as never}>
      <div />
    </CanvasSeat>,
  );
}
const found = (selector: string): Promise<HTMLElement> =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(selector);
    expect(el).not.toBeNull();
    return el!;
  });

beforeEach(async () => {
  Element.prototype.scrollIntoView ??= () => undefined;
  localStorage.clear();
  resetCanvasStore();
  await new Promise<void>((done) => openMenus(done));
});
afterEach(cleanup);

describe("the dashboard kind", () => {
  it("reads as a page: figures on one row, one chart, a flat table, and as of said once in the bar", async () => {
    open(page());
    const body = await found("[data-dashboard]");
    expect([...body.querySelectorAll("[data-figure]")].map((f) => f.textContent)).toEqual(["Outstanding$7,4204 invoices", "Overdue3$6,170", "Balance$2,180"]);
    // Read aloud as the hover says them, whole: never the axis's rounded "$10.4K".
    const chart = screen.getByRole("group", { name: "Paid by month" });
    expect(within(chart).getAllByRole("img").map((m) => m.getAttribute("aria-label"))).toEqual(["Oct, $10,400", "Nov, $12,300"]);
    expect(body.querySelector("table")?.textContent).toContain("Rivera Dental");
    const asOf = await found("[data-dash-asof]");
    expect(asOf.textContent).toMatch(/^As of /);
    expect(document.body.textContent?.match(/As of/g)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(dashHost.refresh).toHaveBeenCalledTimes(1));
  });

  /** Council round 5, sitting E (Sol): Refresh became a spinner in a span while it read, so the keyboard fell off it. */
  it("keeps Refresh where it is, focused, through its read: busy, a second press asks nothing, back to Refresh when the figures land", async () => {
    // The tooltips awake as after his first hover: a cold Refresh's first focus would swap it for the real trigger.
    await act(async () => {
      await tooltipChunk.load();
      warmTooltips();
    });
    open(page());
    await found("[data-dashboard]");
    let done!: () => void;
    dashHost.refresh.mockImplementation(() => new Promise((resolve) => (done = () => resolve({ ...page(), itemId: item.id }))));
    const press = screen.getByRole("button", { name: "Refresh" });
    press.focus();
    fireEvent.click(press);
    await waitFor(() => expect(press.getAttribute("aria-busy")).toBe("true"));
    expect(document.activeElement).toBe(press);
    expect(press.getAttribute("aria-label")).toBe("Reading the figures");
    fireEvent.click(press);
    expect(dashHost.refresh).toHaveBeenCalledTimes(1);
    await act(async () => done());
    await waitFor(() => expect(press.getAttribute("aria-label")).toBe("Refresh"));
    expect(document.activeElement).toBe(press);
  });

  it("opens a figure's source: the sheet, the range, what it counts, and the way to it", async () => {
    open(page());
    await found("[data-dashboard]");
    const trigger = screen.getByRole("button", { name: "Outstanding: $7,420. Where it comes from" });
    // The source trigger is the design system's compact ghost Button, never a raw button.
    expect(trigger.getAttribute("data-variant")).toBe("ghost");
    fireEvent.click(trigger);
    const source = await found("[data-figure-source]");
    expect(source.textContent).toContain("Invoices 2026");
    expect(source.textContent).toContain("Invoices!E2:E48");
    expect(source.textContent).toContain("Amount, summed where Status is not Paid");
    fireEvent.click(screen.getByRole("button", { name: "Open in the sheet" }));
    await waitFor(() => expect(dashHost.openSheet).toHaveBeenCalledWith(SHEET, "Invoices 2026"));
  });

  it("holds a proposed block for his Accept, stepped from the bar where as of would be", async () => {
    const base = page();
    open({ ...base, blocks: [...base.blocks, { id: "b4", kind: "text", text: "Rivera Dental pays slowest.", proposed: { by: "agent:env:t1", at: 1 } }] });
    const block = await found('[data-block="b4"]');
    expect(block.className).toContain("bg-(--add-bg)");
    await waitFor(() => expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy());
    expect(document.querySelector("[data-dash-asof]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(dashHost.review).toHaveBeenCalledWith({ ids: ["b4"] }, "accept"));
    await found("[data-dash-asof]");
  });

  /** Council round 1, sitting E (R1-E10): with the link cut, Reject and Accept stayed live and nothing said why. */
  it("holds a proposed block's Reject and Accept while the link is down, and says the link in the line", async () => {
    const { registry: links } = await import("../../lib/connection/registry");
    const { IDLE_STATUS } = await import("../../lib/connection/types");
    const offline = { ...IDLE_STATUS, transport: "offline" as const };
    vi.spyOn(links, "statusOf").mockImplementation(() => offline);
    vi.spyOn(links, "environment").mockReturnValue({ id: "local", name: "The box" } as never);
    try {
      const base = page();
      open({ ...base, blocks: [...base.blocks, { id: "b4", kind: "text", text: "Rivera Dental pays slowest.", proposed: { by: "agent:env:t1", at: 1 } }] });
      await found('[data-block="b4"]');
      const accept = await waitFor(() => screen.getByRole<HTMLButtonElement>("button", { name: "Accept" }));
      expect(accept.disabled).toBe(true);
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Reject" }).disabled).toBe(true);
      // The link's own words (`useHostLinkDown`), the computer named, with Retry beside them.
      const line = await found("[data-quiet-line]");
      expect(line.textContent).toMatch(/^The box /);
      expect(within(line).getByRole("button", { name: "Retry" })).toBeTruthy();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("dims the page when a sheet moved, says a failed read once, and says an empty page with where to ask", async () => {
    open(page({ stale: true }));
    const body = await found("[data-dashboard]");
    expect(body.getAttribute("data-stale")).toBe("true");
    expect(body.querySelector(".bg-\\(--chart-neutral-stale\\)")).not.toBeNull();
    expect(body.querySelector("[data-figure] button span")?.className).toContain("text-muted-foreground");
    cleanup();
    open(page({ failed: "Invoices!Z9 is not a range" }));
    await waitFor(() => expect(screen.getByText("Couldn't read the figures")).toBeTruthy());
    cleanup();
    open(page({ blocks: [], asOf: null }));
    await waitFor(() => expect(screen.getByText("No numbers yet")).toBeTruthy());
    expect(screen.getByText("Ask for one in the thread.")).toBeTruthy();
    cleanup();
    // A read that failed with no figures to show is the failure in the body, never "No numbers yet" under a red line.
    open(page({ blocks: [], asOf: null, failed: "Invoices!Z9 is not a range" }));
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")?.textContent).toContain("Invoices!Z9 is not a range"));
    expect(screen.queryByText("No numbers yet")).toBeNull();
    expect(screen.queryByText("Couldn't read the figures")).toBeNull();
    cleanup();
    // Read once, then nothing drawn: the bar says no "As of" over an empty body.
    open(page({ blocks: [], failed: "Invoices!Z9 is not a range" }));
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")).toBeTruthy());
    expect(document.querySelector("[data-dash-asof]")).toBeNull();
  });

  it("stresses the current bar only on a run of periods", async () => {
    const base = page();
    const chart = { ...base.blocks[1], bars: [{ label: "Valorant", value: 4 }, { label: "Marvel Rivals", value: 0 }] } as (typeof base.blocks)[number];
    open({ ...base, blocks: [base.blocks[0], chart] });
    const body = await found("[data-dashboard]");
    expect(body.querySelector('[data-bar="now"]')).toBeNull();
    cleanup();
    open(page());
    const months = await found("[data-dashboard]");
    expect(months.querySelectorAll('[data-bar="now"]')).toHaveLength(1);
  });

  it("says a page out of date in the bar, before its as of", async () => {
    open(page({ stale: true }));
    const asOf = await found("[data-dash-asof]");
    expect(asOf.textContent).toMatch(/^Out of dateAs of /);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(document.querySelector("[data-dash-asof]")?.textContent).toMatch(/^As of /));
  });

  it("while the page loads draws its own figures and a chart from a sample, the chart one bone at its height", async () => {
    open(page());
    dashHost.open.mockImplementationOnce(() => new Promise(() => {}));
    const loading = await found("[data-dashboard-loading]");
    const drawing = loading.closest("[skullet-loading]")!;
    expect(drawing.getAttribute("aria-hidden")).toBe("true");
    expect(loading.querySelectorAll("[data-figure]")).toHaveLength(3);
    expect(loading.querySelector<HTMLElement>("section [data-bone]")!.className).toContain("h-[168px]");
    expect(loading.querySelector("[data-chart]")).toBeNull();
    expect(document.querySelector("[data-dashboard]")).toBeNull();
    expect(document.querySelector("[data-slot=skeleton]")).toBeNull();
  });

  it("holds a bone in the bar while the page loads, and says a failed open in the middle of the body with Retry", async () => {
    open(page());
    let fail: (e: Error) => void = () => undefined;
    dashHost.open.mockImplementationOnce(() => new Promise((_, no) => (fail = no)));
    await found("[data-dash-bar-bone]");
    expect(document.querySelector("[data-dashboard-loading]")).not.toBeNull();
    await waitFor(() => expect(dashHost.open).toHaveBeenCalled());
    fail(new Error("The sheet is gone"));
    await waitFor(() => expect(screen.getByText("Couldn't open this dashboard")).toBeTruthy());
    // The body's centred failure (`OpenFailed`) with its reason, not a red line over an empty pane.
    expect(document.querySelector("[data-canvas-failed]")?.textContent).toContain("The sheet is gone");
    expect(document.querySelector("[data-dashboard-loading]")).toBeNull();
    expect(document.querySelector("[data-dash-bar-bone]")).toBeNull();
    // Council round 12 (the walk): Retry cleared the failure to bones at once. It spins in place, the failure kept, until
    // its read answers: a cause again, then the page.
    let answer!: (v: DashboardView | Error) => void;
    dashHost.open.mockImplementation(() => new Promise((yes, no) => (answer = (v) => (v instanceof Error ? no(v) : yes(v)))));
    const retry = () => screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
    fireEvent.click(retry());
    expect(retry().disabled).toBe(true);
    expect(retry().querySelector("[data-busy]")).not.toBeNull();
    expect(screen.getByText("Couldn't open this dashboard")).toBeTruthy();
    expect(document.querySelector("[data-dashboard-loading]")).toBeNull();
    await act(async () => answer(new Error("The sheet is still gone")));
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")?.textContent).toContain("The sheet is still gone"));
    expect(retry().disabled).toBe(false);
    fireEvent.click(retry());
    await act(async () => answer({ ...page(), itemId: item.id }));
    await found("[data-dashboard]");
    expect(screen.queryByText("Couldn't open this dashboard")).toBeNull();
  });
});

describe("the dashboard's checks (perf M10)", () => {
  it("makes no open in five minutes while its host pushes the page, and checks again after a quiet spell", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let pushed: ((v: DashboardView) => void) | null = null;
      open(page());
      dashHost.watch = (on) => ((pushed = on), () => undefined);
      // (the watch is taken as the body mounts: open again with the push-capturing host)
      cleanup();
      host.current = fakeHost([item], host as never);
      render(
        <CanvasSeat session={{ id: "t1", environmentId: "local" }} kinds={kinds() as never}>
          <div />
        </CanvasSeat>,
      );
      await found("[data-dashboard]");
      const opens = dashHost.open.mock.calls.length;
      for (let t = 0; t < 15; t++) {
        await act(async () => void vi.advanceTimersByTime(20_000));
        act(() => pushed!(page({ itemId: item.id })));
      }
      expect(dashHost.open.mock.calls.length).toBe(opens);
      await act(async () => void vi.advanceTimersByTime(31_000));
      expect(dashHost.open.mock.calls.length).toBe(opens + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the dashboard kind, round two", () => {
  it("marks the page out of date when a read after the first fails, until a read answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      open(page());
      const body = await found("[data-dashboard]");
      expect(body.hasAttribute("data-stale")).toBe(false);
      dashHost.open.mockRejectedValueOnce(new Error("not connected"));
      await act(async () => void vi.advanceTimersByTime(30_000));
      await waitFor(() => expect(document.querySelector("[data-dash-asof]")?.textContent).toMatch(/^Out of dateAs of /));
      expect(document.querySelector("[data-dashboard]")?.getAttribute("data-stale")).toBe("true");
      // The figures stay, and no state line takes the place of the page.
      expect(document.querySelectorAll("[data-figure]")).toHaveLength(3);
      expect(screen.queryByText("Couldn't open this dashboard")).toBeNull();
      await act(async () => void vi.advanceTimersByTime(30_000));
      await waitFor(() => expect(document.querySelector("[data-dash-asof]")?.textContent).toMatch(/^As of /));
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the page out of date when Refresh fails", async () => {
    open(page());
    await found("[data-dash-asof]");
    dashHost.refresh.mockRejectedValueOnce(new Error("not connected"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(document.querySelector("[data-dash-asof]")?.textContent).toMatch(/^Out of dateAs of /));
  });

  it("says each bar's whole value to a screen reader, so two that round to one tick stay apart", async () => {
    const base = page();
    const close = { ...base.blocks[1], title: "Paid by month", bars: [{ label: "Oct", value: 12340 }, { label: "Nov", value: 12310.5 }] } as (typeof base.blocks)[number];
    open({ ...base, blocks: [close] });
    const chart = (await found("[data-dashboard]")).querySelector<HTMLElement>("[data-chart]")!;
    const said = [...chart.querySelectorAll('[role="img"]')].map((m) => m.getAttribute("aria-label"));
    expect(said).toEqual(["Oct, $12,340", "Nov, $12,310.5"]);
    expect(said.join()).not.toContain("K");
  });

  it("draws a negative bar below zero on a signed axis, and says its amount with the minus sign", async () => {
    const base = page();
    const mixed = { ...base.blocks[1], title: "Net by month", bars: [{ label: "Oct", value: 10400 }, { label: "Nov", value: -2000 }] } as (typeof base.blocks)[number];
    open({ ...base, blocks: [mixed] });
    const body = await found("[data-dashboard]");
    const chart = body.querySelector<HTMLElement>("[data-chart]")!;
    // The compact form may keep a ".0" by the runtime's ICU; the sign is what is under test.
    const words = (s: string | null): string => (s ?? "").replace(/\.0(?=K|,|$)/g, "");
    expect([...chart.querySelectorAll('[role="img"]')].map((m) => m.getAttribute("aria-label"))).toEqual(["Oct, $10,400", "Nov, \u2212$2,000"]);
    expect([...chart.querySelectorAll("[data-tick]")].map((t) => words(t.textContent))).toEqual(["\u2212$5K", "$0", "$5K", "$10K", "$15K"]);
    // Zero sits a quarter up the plot: the rise starts there, the fall hangs from it.
    const [up, down] = [...chart.querySelectorAll<HTMLElement>("i[data-bar]")];
    expect(up.style.bottom).toBe("25%");
    expect(down.dataset.sign).toBe("negative");
    expect(down.className).toContain("rounded-b-[3px]");
    expect(parseFloat(down.style.bottom) + parseFloat(down.style.height)).toBeCloseTo(25);
    expect(parseFloat(down.style.height)).toBeCloseTo(10);
    expect(chart.querySelector("[data-zero]")).not.toBeNull();
    cleanup();
    const loss = { ...base.blocks[1], title: "Refunds", bars: [{ label: "Valorant", value: -300 }, { label: "Marvel Rivals", value: -1200 }] } as (typeof base.blocks)[number];
    open({ ...base, blocks: [loss] });
    const all = (await found("[data-dashboard]")).querySelector<HTMLElement>("[data-chart]")!;
    expect([...all.querySelectorAll("[data-tick]")].map((t) => words(t.textContent))).toEqual(["\u2212$1.5K", "\u2212$1K", "\u2212$500", "$0"]);
    for (const bar of all.querySelectorAll<HTMLElement>("i[data-bar]")) expect(bar.dataset.sign).toBe("negative");
    expect(all.querySelectorAll("i[data-bar]")[1]!.getAttribute("style")).toContain("height: 80%");
  });

  it("lays three figures up to 360px, then two, then one, and lets a figure's line truncate", async () => {
    open(page());
    const body = await found("[data-dashboard]");
    const row = body.querySelector("[data-figure]")!.parentElement!;
    expect(row.className).toContain("@max-[360px]:grid-cols-2");
    expect(row.className).toContain("@max-[280px]:grid-cols-1");
    const sub = [...body.querySelectorAll('[data-figure="f1"] span')].find((el) => el.textContent === "4 invoices")!;
    expect(sub.className).toContain("truncate");
    expect(sub.className).not.toContain("whitespace-nowrap");
  });
});

describe("the dashboard kind, round thirteen", () => {
  it("lets the keyboard walk the chart's marks, one Tab stop, each showing on focus the readout it shows on hover", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    open(page());
    const chart = (await found("[data-dashboard]")).querySelector<HTMLElement>("[data-chart]")!;
    expect(chart.getAttribute("role")).toBe("group");
    // The ticks and the labels are for the eye: each value is said once, by its mark.
    expect(chart.querySelector("[data-tick]")!.closest("[aria-hidden]")).toBeTruthy();
    expect(chart.querySelector("[data-chart-labels]")!.getAttribute("aria-hidden")).toBe("true");
    const marks = [...chart.querySelectorAll<HTMLElement>('[role="img"]')];
    expect(marks.map((m) => m.getAttribute("tabindex"))).toEqual(["0", "-1"]);
    expect(marks[0]!.className).toContain("focus-ring");
    const tip = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent;
    act(() => marks[0]!.focus());
    await waitFor(() => expect(tip()).toBe("Oct, $10,400"));
    fireEvent.keyDown(marks[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(marks[1]);
    await waitFor(() => expect(tip()).toBe("Nov, $12,300"));
    expect(marks.map((m) => m.getAttribute("tabindex"))).toEqual(["-1", "0"]);
    fireEvent.keyDown(marks[1]!, { key: "Home" });
    expect(document.activeElement).toBe(marks[0]);
  });
});

describe("the dashboard kind, round five", () => {
  it("gives each category label its bar's column, truncates it, and says a cut label whole on hover", async () => {
    const base = page();
    const chart = { ...base.blocks[1], bars: [{ label: "Valorant", value: 4 }, { label: "Marvel Rivals Spring Invitational", value: 2 }] } as (typeof base.blocks)[number];
    const width = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "Marvel Rivals Spring Invitational" ? 200 : 0;
    });
    const client = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(60);
    try {
      await act(async () => {
        warmTooltips();
        await tooltipChunk.load();
      });
      open({ ...base, blocks: [base.blocks[0], chart] });
      const body = await found("[data-dashboard]");
      const plot = body.querySelector<HTMLElement>("[data-chart]")!;
      const labels = plot.querySelector<HTMLElement>("[data-chart-labels]")!;
      // The labels' row and the bars' row share one column per bar.
      expect(labels.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
      expect(plot.querySelector<HTMLElement>(".justify-items-center")!.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
      const each = [...labels.querySelectorAll<HTMLElement>("[data-chart-label]")];
      expect(each.map((l) => l.textContent)).toEqual(["Valorant", "Marvel Rivals Spring Invitational"]);
      for (const l of each) {
        expect(l.className).toContain("truncate");
        expect(l.className).toContain("min-w-0");
        expect(l.className).not.toContain("whitespace-nowrap");
        expect(l.className.split(" ")).not.toContain("w-0");
      }
      // The cut label takes its tooltip; the whole one mounts none.
      await waitFor(() => expect(each[1].getAttribute("data-slot")).toBe("tooltip-trigger"));
      expect(each[0].getAttribute("data-slot")).not.toBe("tooltip-trigger");
    } finally {
      width.mockRestore();
      client.mockRestore();
    }
  });
});

describe("the dashboard kind, round eight", () => {
  const proposal = { by: "agent:env:t1", at: 1 };
  const fig = (id: string, label: string) => ({ id, label, format: "number" as const, from: { ...from("Invoices!E2:E48", label), agg: "count" as const }, value: "1" });

  it("gives each proposed figure block its own row and anchor, and outlines only the one stepped to", async () => {
    const base = page();
    open({
      ...base,
      blocks: [
        { id: "s1", kind: "figures", figures: [fig("a", "Open")] },
        { id: "s2", kind: "figures", figures: [fig("b", "Closed")] },
        { id: "p1", kind: "figures", figures: [fig("c", "Late")], proposed: proposal },
        { id: "p2", kind: "figures", figures: [fig("d", "Paid")], proposed: proposal },
      ],
    });
    const first = await found('[data-block="p1"]');
    const second = await found('[data-block="p2"]');
    expect(first).not.toBe(second);
    // Each proposed row holds its own block's figures alone.
    expect([...first.querySelectorAll("[data-figure]")].map((f) => f.getAttribute("data-figure"))).toEqual(["c"]);
    expect([...second.querySelectorAll("[data-figure]")].map((f) => f.getAttribute("data-figure"))).toEqual(["d"]);
    // Settled figures keep their one row.
    const settled = document.querySelector('[data-figure="a"]')!.parentElement!;
    expect(settled.querySelector('[data-figure="b"]')).not.toBeNull();
    // The stepper's current change is outlined; the other proposal is not.
    await waitFor(() => expect(first.className).toContain("outline-solid"));
    expect(second.className).not.toContain("outline-solid");
    fireEvent.click(screen.getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(second.className).toContain("outline-solid"));
    expect(first.className).not.toContain("outline-solid");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(dashHost.review).toHaveBeenCalledWith({ ids: ["p2"] }, "accept"));
  });
});

describe("the chart's axis", () => {
  it("steps in three round steps whose top clears the largest bar, whole steps for whole numbers", () => {
    expect(axis(12300, true)).toEqual({ step: 5000, top: 15000 });
    expect(axis(9800, true)).toEqual({ step: 5000, top: 15000 });
    expect(axis(5, true)).toEqual({ step: 2, top: 6 });
    expect(axis(3, true)).toEqual({ step: 1, top: 3 });
    expect(axis(2, true)).toEqual({ step: 1, top: 3 });
    expect(axis(0.6, false).step).toBeCloseTo(0.2);
    expect(axis(0, true)).toEqual({ step: 1, top: 3 });
  });

  it("keeps zero on a signed axis, with round steps on both sides", () => {
    expect(signedAxis(0, 12300, true)).toEqual({ step: 5000, top: 15000, bottom: 0, ticks: [0, 5000, 10000, 15000] });
    expect(signedAxis(-2000, 12300, true)).toEqual({ step: 5000, top: 15000, bottom: -5000, ticks: [-5000, 0, 5000, 10000, 15000] });
    expect(signedAxis(-1200, -300, true)).toEqual({ step: 500, top: 0, bottom: -1500, ticks: [-1500, -1000, -500, 0] });
    expect(signedAxis(-0.5, 0.4, false).ticks).toEqual([-0.5, 0, 0.5]);
  });

  it("knows a run of periods from categories", () => {
    expect(isTimeSeries(["Oct", "Nov"])).toBe(true);
    expect(isTimeSeries(["June", "July", "August"])).toBe(true);
    expect(isTimeSeries(["Q1 2026", "Q2 2026"])).toBe(true);
    expect(isTimeSeries(["2025", "2026"])).toBe(true);
    expect(isTimeSeries(["2026-10", "2026-11"])).toBe(true);
    expect(isTimeSeries(["Valorant", "Marvel Rivals"])).toBe(false);
    expect(isTimeSeries(["Nov"])).toBe(false);
  });
});

/** Council round 10 (Opus could not judge): a page read from LifeOS sheets while the host's LifeOS is down. */
describe("a dashboard read from LifeOS sheets while LifeOS is down", () => {
  const st = (state: string) => ({ lifeos: { state, ...(state === "pairing" ? { expiresAt: Date.now() + 60_000 } : {}) }, keys: [] }) as never;
  const NOT_SIGNED_IN = "This host is not signed in to LifeOS";
  let restore: () => void = () => undefined;
  beforeEach(async () => {
    const { registry } = await import("../../lib/connection");
    // The line names the computer the page is on.
    Object.assign(registry, { environment: (id: string) => ({ id, name: "The box" }) });
    restore = () => void delete (registry as { environment?: unknown }).environment;
  });
  afterEach(async () => {
    restore();
    (await import("../shell/lifeos")).resetLifeos();
  });

  it("says the host's live state once, in the read's place, with its press and no Refresh, and reads again once connected", async () => {
    const { setLifeosStatus } = await import("../shell/lifeos");
    setLifeosStatus("local", st("signed-out"));
    open(page({ failed: NOT_SIGNED_IN, lifeos: "signed-out" }));
    const line = await found("[data-canvas-state]");
    expect(line.getAttribute("data-canvas-state")).toBe("needs");
    expect(line.textContent).toContain("Not signed in to LifeOS on the box");
    expect(within(line).getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByText("Couldn't read the figures")).toBeNull();
    expect(screen.queryByText(NOT_SIGNED_IN)).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    // The figures stay, read as of before.
    expect(document.querySelectorAll("[data-figure]")).toHaveLength(3);
    act(() => setLifeosStatus("local", st("pairing")));
    await waitFor(() => expect(document.querySelector("[data-canvas-state]")?.textContent).toContain("The LifeOS sign-in on the box waits for your approval"));
    expect(screen.getByRole("button", { name: "Show the code" })).toBeTruthy();
    act(() => setLifeosStatus("local", st("connecting")));
    await waitFor(() => expect(document.querySelector("[data-canvas-state]")?.textContent).toBe("LifeOS is still connecting on the box"));
    expect(dashHost.refresh).not.toHaveBeenCalled();
    act(() => setLifeosStatus("local", st("connected")));
    await waitFor(() => expect(dashHost.refresh).toHaveBeenCalledTimes(1));
  });

  /** Council round 12 (Sol rest 2): back on connected, the line fell back to the saved failure and the bar lost its spinner. */
  it("shows the read's own spinner in the bar once LifeOS is back, with no line, until the figures land", async () => {
    const { setLifeosStatus } = await import("../shell/lifeos");
    setLifeosStatus("local", st("signed-out"));
    open(page({ failed: NOT_SIGNED_IN, lifeos: "signed-out" }));
    await found("[data-canvas-state]");
    let done!: () => void;
    dashHost.refresh.mockImplementation(() => new Promise((resolve) => (done = () => resolve({ ...page(), itemId: item.id, asOf: page().asOf! + 60_000 }))));
    act(() => setLifeosStatus("local", st("connected")));
    await waitFor(() => expect(dashHost.refresh).toHaveBeenCalledTimes(1));
    // Every reader has settled what it can: the bar's own status reader too, before the figures.
    await act(async () => new Promise((settle) => setTimeout(settle, 20)));
    expect(document.querySelector("[data-canvas-state]")).toBeNull();
    expect(screen.queryByText("Couldn't read the figures")).toBeNull();
    expect(screen.queryByText(NOT_SIGNED_IN)).toBeNull();
    expect(screen.getByRole("button", { name: "Reading the figures" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    await act(async () => done());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reading the figures" })).toBeNull());
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
    expect(document.querySelector("[data-canvas-state]")).toBeNull();
  });

  it("says the host's silence red with Retry, which reads the page again", async () => {
    const { setLifeosUnanswered } = await import("../shell/lifeos");
    setLifeosUnanswered("local");
    open(page({ failed: "LifeOS is unreachable", lifeos: "unreachable" }));
    const line = await found("[data-canvas-state]");
    expect(line.getAttribute("data-canvas-state")).toBe("failed");
    expect(line.textContent).toContain("The box did not answer");
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(dashHost.refresh).toHaveBeenCalledTimes(1));
  });

  it("asks the box's status again on Retry before the figures, so the line goes once the box answers", async () => {
    const { setLifeosUnanswered } = await import("../shell/lifeos");
    setLifeosUnanswered("local");
    open(page({ failed: "LifeOS is unreachable", lifeos: "unreachable" }));
    const line = await found("[data-canvas-state]");
    const link = host.current!.link;
    const ask = link.request;
    const asked: string[] = [];
    link.request = async (method: string, params?: Record<string, unknown>) => (asked.push(method), method === "work.lifeos.status" ? st("connected") : ask(method, params));
    // The box reads the sheets again once its LifeOS answers.
    dashHost.refresh.mockImplementation(async () => ({ ...page(), itemId: item.id }));
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(document.querySelector("[data-canvas-state]")).toBeNull());
    expect(asked[0]).toBe("work.lifeos.status");
    expect(dashHost.refresh).toHaveBeenCalled();
  });

  /** Council round 11 (the walk): back on connected, a canvas open LifeOS could not make said its old cause while it read again. */
  it("waits in the body's place while it reads again once LifeOS is back, never the old cause", async () => {
    const { setLifeosStatus } = await import("../shell/lifeos");
    setLifeosStatus("local", st("signed-out"));
    open(page({ blocks: [], asOf: null, failed: NOT_SIGNED_IN }));
    await found("[data-lifeos-down]");
    let done!: () => void;
    dashHost.refresh.mockImplementation(() => new Promise((resolve) => (done = () => resolve({ ...page(), itemId: item.id }))));
    act(() => setLifeosStatus("local", st("connected")));
    await found("[data-canvas-again]");
    expect(document.querySelector("[data-lifeos-down]")).toBeNull();
    expect(screen.queryByText("Couldn't open this dashboard")).toBeNull();
    await act(async () => done());
    await waitFor(() => expect(document.querySelectorAll("[data-figure]")).toHaveLength(3));
  });

  it("says it in the body's place when no figures were read, as any canvas open LifeOS could not make", async () => {
    const { setLifeosStatus } = await import("../shell/lifeos");
    setLifeosStatus("local", st("refused"));
    open(page({ blocks: [], asOf: null, failed: NOT_SIGNED_IN }));
    const body = await found("[data-lifeos-down]");
    expect(body.getAttribute("data-lifeos-down")).toBe("refused");
    expect(body.textContent).toBe("LifeOS refused the box's sign-inSign in");
    expect(screen.queryByText("Couldn't open this dashboard")).toBeNull();
  });
});
