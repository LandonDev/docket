// @vitest-environment jsdom
/**
 * Mileage and pay from the calendar: a whole offer is added on one press
 * with its own values, an estimate is reviewed first and says so, Add all
 * takes every whole offer, Skip drops one, a trip typed by hand can start
 * from one of the job's events, and the mileage rate is saved for the
 * period's year.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarOffer, MoneyRead } from "@shared/contract-work-money";
import type { Period } from "@shared/work/money";

const host: { asked: { method: string; params: Record<string, unknown> }[]; read: (p: Period) => MoneyRead; answer: (method: string, params: Record<string, unknown>) => unknown } = {
  asked: [],
  read: () => {
    throw new Error("unset");
  },
  answer: () => null,
};
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<object>()),
  registry: {
    primary: () => ({ environmentId: "mac" }),
    linkOf: () => ({
      onPush: () => () => {},
      onOpen: () => () => {},
      request: async (method: string, params: Record<string, unknown>) => {
        host.asked.push({ method, params });
        if (method === "work.money.read") return host.read({ from: params.from as string, to: params.to as string });
        return host.answer(method, params);
      },
    }),
  },
}));
const toast = Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(() => "t"), dismiss: vi.fn() });
vi.mock("../../components/ui/toaster", async (original) => ({ ...(await original<object>()), loadToast: async () => toast }));

const { Head, View, setMoneyPeriod } = await import("./MoneyView");
const { readOf } = await import("./money.fixtures");

const props = { env: "box", workspace: { id: "ws", environmentId: "box", name: "Refereeing", kind: "work", sector: "ref" }, sector: "ref", lifeos: {}, startThread: () => {} } as never;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const asked = (method: string) => host.asked.filter((a) => a.method === method).map((a) => a.params);
const offer = (eventId: string, over: Partial<CalendarOffer> = {}): CalendarOffer => ({ eventId, date: "2026-11-21", title: "Varsity at Harrison", place: "Harrison HS", fee: 7500, miles: 24, measured: true, ...over });

function mount() {
  return render(
    <>
      <Head {...props} />
      <View {...props} />
    </>,
  );
}

beforeEach(() => {
  host.asked.length = 0;
  host.read = (p) => readOf(p);
  host.answer = (method) => (method === "work.money.trip" ? { pay: { ok: true, ref: "r", row: 50 }, trip: { row: 3, ref: "m", value: 1680 } } : method === "work.money.events" ? { events: [offer("e9", { title: "JV at Millbrook", date: "2026-11-14", fee: null, miles: 31 })] } : null);
  toast.mockClear();
  setMoneyPeriod({ span: "month", year: 2026, month: 11 });
});
afterEach(cleanup);

describe("trips and pay from the calendar", () => {
  // Round 4 of area P (R4-O1): at 400px the day was clipped to "Sat Nov" and nothing said the rest.
  it("says the whole row in the words' tip while the day is cut or the miles dropped, and nothing while all shows", async () => {
    const { tooltipChunk, warmTooltips } = await import("../../components/ui/tooltip");
    await act(async () => {
      await tooltipChunk.load();
      warmTooltips();
    });
    host.read = (p) => readOf(p, undefined, { calendar: [offer("e1")] });
    let dropped = false;
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return dropped && this.hasAttribute("data-facts") ? 32 : 16;
    });
    const high = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(16);
    try {
      mount();
      await settle();
      const words = () => document.querySelector<HTMLElement>("[data-calendar-offer=e1] [data-row-words]")!;
      expect(words().hasAttribute("data-base-ui-tooltip-trigger")).toBe(false);
      cleanup();
      dropped = true;
      mount();
      await settle();
      expect(words().hasAttribute("data-base-ui-tooltip-trigger")).toBe(true);
      fireEvent.pointerEnter(words());
      fireEvent.mouseEnter(words());
      fireEvent.focus(words());
      await act(async () => {});
      fireEvent.pointerMove(words());
      fireEvent.mouseMove(words());
      await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
      const title = words().firstElementChild!.textContent;
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(`${title}, Sat Nov 21, 24 mi`);
    } finally {
      tall.mockRestore();
      high.mockRestore();
    }
  });

  it("adds a whole offer with its own values, and offers Review for an estimate", async () => {
    host.read = (p) => readOf(p, undefined, { calendar: [offer("e1"), offer("e2", { title: "Freshman at Oak Ridge", miles: 40, measured: false })] });
    mount();
    await settle();
    const row = document.querySelector("[data-calendar-offer=e1]") as HTMLElement;
    expect(row.textContent).toContain("Sat Nov 21");
    expect([...row.querySelectorAll("[data-offer-fact]")].map((f) => f.textContent)).toEqual(["Sat Nov 21", "24 mi"]);
    // The miles carry their comma, so a day never ends in one when they give way; they drop whole, and the day, which
    // cannot drop, cuts with an ellipsis rather than be clipped mid-word (round 4 of area P, R4-O1).
    expect(row.querySelectorAll("[data-offer-fact]")[1]!.className).toContain("before:content-[',']");
    expect(row.querySelector("[data-offer-fact]")!.parentElement!.className).toContain("flex-wrap");
    expect(row.querySelector("[data-offer-fact]")!.className).toContain("first:truncate");
    expect(row.querySelector("[data-offer-fact]")!.className).toContain("first:min-w-0");
    // Round 3 of area P: the day and miles stand under the event's name on its edge, not after it.
    expect(row.querySelector("[data-offer-facts]")!.parentElement!.className).toContain("flex-col");
    // The fee stands in the amount's cell, on the edge a receipt's amount ends on.
    expect(row.querySelector(".text-end")?.textContent).toBe("$75.00");
    expect(row.textContent).not.toContain("·");
    expect(within(document.querySelector("[data-calendar-offer=e2]") as HTMLElement).getByRole("button", { name: "Review Freshman at Oak Ridge" })).toBeTruthy();
    // One whole offer: no Add all.
    expect(screen.queryByRole("button", { name: "Add all" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Add Varsity at Harrison" }));
    await settle();
    expect(asked("work.money.trip")).toEqual([{ workspaceId: "ws", eventId: "e1", date: "2026-11-21", title: "Varsity at Harrison", place: "Harrison HS", miles: 24, fee: 7500 }]);
  });

  it("adds every whole offer with Add 2 when one needs Review", async () => {
    host.read = (p) => readOf(p, undefined, { calendar: [offer("e1"), offer("e2", { title: "JV at Millbrook" }), offer("e3", { fee: null, title: "Scrimmage" })] });
    mount();
    await settle();
    // Two of three can be added: the label says its reach.
    fireEvent.click(screen.getByRole("button", { name: "Add 2" }));
    await settle();
    await settle();
    expect(asked("work.money.trip").map((p) => p.eventId)).toEqual(["e1", "e2"]);
  });

  it("skips an offer from its row's menu", async () => {
    host.read = (p) => readOf(p, undefined, { calendar: [offer("e1")] });
    mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "More for Varsity at Harrison" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Skip" }));
    await settle();
    expect(asked("work.money.skip")).toEqual([{ workspaceId: "ws", eventId: "e1" }]);
  });

  it("reviews an estimate, says it is one, and adds what he settles on", async () => {
    host.read = (p) => readOf(p, undefined, { calendar: [offer("e2", { title: "Freshman at Oak Ridge", miles: 40, measured: false })] });
    mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Review Freshman at Oak Ridge" }));
    const dialog = await screen.findByRole("dialog", { name: "Trip" });
    expect(within(dialog).getByText("Estimated: check the miles")).toBeTruthy();
    const miles = within(dialog).getByLabelText("Miles there and back") as HTMLInputElement;
    expect(miles.value).toBe("40");
    fireEvent.change(miles, { target: { value: "36" } });
    expect(within(dialog).queryByText("Estimated: check the miles")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await settle();
    expect(asked("work.money.trip")).toEqual([{ workspaceId: "ws", eventId: "e2", date: "2026-11-21", title: "Freshman at Oak Ridge", place: "Harrison HS", miles: 36, fee: 7500 }]);
  });

  it("types a trip by hand, starting from one of the job's events", async () => {
    mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Trip…" }));
    const dialog = await screen.findByRole("dialog", { name: "Trip" });
    await settle();
    expect(asked("work.money.events")).toEqual([{ workspaceId: "ws" }]);
    fireEvent.click(within(dialog).getByRole("combobox", { name: "From the calendar" }));
    const pick = await screen.findByRole("option", { name: "Sat Nov 14, JV at Millbrook" });
    await act(async () => {
      fireEvent.pointerDown(pick, { pointerType: "mouse" });
      fireEvent.click(pick);
    });
    await settle();
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("JV at Millbrook");
    expect((within(dialog).getByLabelText("Miles there and back") as HTMLInputElement).value).toBe("31");
    fireEvent.change(within(dialog).getByLabelText("Fee"), { target: { value: "60" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await settle();
    expect(asked("work.money.trip")).toEqual([{ workspaceId: "ws", eventId: "e9", date: "2026-11-14", title: "JV at Millbrook", place: "Harrison HS", miles: 31, fee: 6000, reopen: true }]);
  });

  it("adds a miles-only trip with a fee of 0, and keeps Add off with neither miles nor a fee", async () => {
    mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Trip…" }));
    const dialog = await screen.findByRole("dialog", { name: "Trip" });
    await settle();
    const add = within(dialog).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Clinic at Oak Ridge" } });
    fireEvent.change(within(dialog).getByLabelText("Fee"), { target: { value: "0" } });
    expect(add.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Miles there and back"), { target: { value: "18" } });
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await settle();
    expect(asked("work.money.trip")).toEqual([expect.objectContaining({ title: "Clinic at Oak Ridge", miles: 18 })]);
    expect(asked("work.money.trip")[0]).not.toHaveProperty("fee");
  });

  it("saves the mileage rate for the period's year", async () => {
    mount();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Mileage rate…" }));
    const dialog = await screen.findByRole("dialog", { name: "Mileage rate for 2026" });
    expect(within(dialog).getByText("Later years without a rate use the most recent one.")).toBeTruthy();
    const rate = within(dialog).getByLabelText("Per mile") as HTMLInputElement;
    expect(rate.value).toBe("0.70");
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    // A lone "$", an empty field and zero keep Save off.
    for (const text of ["$", "", "0", "$ 0.00"]) {
      fireEvent.change(rate, { target: { value: text } });
      expect(save.disabled).toBe(true);
    }
    fireEvent.change(rate, { target: { value: "0.725" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await settle();
    expect(asked("work.money.rate")).toEqual([{ workspaceId: "ws", year: 2026, rate: 0.725 }]);
  });
});
