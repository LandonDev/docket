// @vitest-environment jsdom
/**
 * A Today row says whatever its columns cut, on hover and focus, only while something is cut: the title, the second
 * line, and the job's whole name, which the 112px job column cuts on a long name and which leads the second line under
 * 480px (docs/agents/work-today.md, docs/DESIGN.md "Today": the dot is never the only cue to the job).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tooltipChunk, warmTooltips } from "../../components/ui/tooltip";
import { TodayRowView } from "./TodayRow";
import type { TodayRow } from "./types";

beforeAll(async () => {
  await act(async () => {
    await tooltipChunk.load();
    warmTooltips();
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row: TodayRow = { key: "due:1", section: "due", sector: "unify", title: "Send the venue the floor plan", detail: "Due today", open: () => undefined };
const JOB = "UnifyPlatforms client services and events";

/** Draws the row with only the element `cut` picks measuring wider than its box. */
function draw(cut: (el: HTMLElement) => boolean) {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return cut(this) ? 300 : 100;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  return render(<TodayRowView row={row} job={JOB} />);
}

/** Focuses the row's open control, as the arrows and Tab do, and answers the tip that shows, if any. */
async function tipOf(container: HTMLElement): Promise<Element | null> {
  await act(async () => {
    container.querySelector<HTMLElement>("[data-row-open]")!.focus();
    await new Promise((r) => setTimeout(r, 50));
  });
  return document.querySelector('[data-slot="tooltip-content"]');
}

it("holds the tick and its Space shortcut until the job's link returns", () => {
  const complete = vi.fn(async () => {});
  const task: TodayRow = { ...row, lead: { kind: "tick", label: "Mark task done", run: complete } };
  const shown = render(<TodayRowView row={task} job={JOB} tickHeld />);
  const tick = () => screen.getByRole("checkbox", { name: "Mark task done" });
  expect(tick().matches('[disabled], [aria-disabled="true"]')).toBe(true);
  fireEvent.keyDown(screen.getByRole("button", { name: `${row.title}, ${row.detail}` }), { key: " " });
  expect(tick().getAttribute("aria-checked")).toBe("false");
  expect(complete).not.toHaveBeenCalled();
  shown.rerender(<TodayRowView row={task} job={JOB} />);
  expect(tick().matches('[disabled], [aria-disabled="true"]')).toBe(false);
});

describe("a Today row's whole words", () => {
  it("draws no tooltip while nothing is cut", async () => {
    const { container } = draw(() => false);
    expect(await tipOf(container)).toBeNull();
  });

  it("says the job's whole name when its column cuts it, with the title and detail", async () => {
    const { container } = draw((el) => el.textContent === JOB && el.classList.contains("truncate"));
    const tip = await tipOf(container);
    expect(tip?.textContent).toContain(row.title);
    expect(tip?.querySelector("[data-tip-detail]")?.textContent).toBe(`${JOB} Due today`);
  });

  it("names the job in the tip when the narrow second line, which the job leads, is cut", async () => {
    const { container } = draw((el) => el.hasAttribute("data-row-detail"));
    expect((await tipOf(container))?.querySelector("[data-tip-detail]")?.textContent).toBe(`${JOB} Due today`);
  });
});

it("gives the second line the row's width under 480px, the job's name still first: up to two lines under the dot and the fact", () => {
  const request: TodayRow = { key: "meet:booking.asked:b1", section: "meet", sector: "purdue", title: "Intro call", detail: "A request waits for you", when: "Tue 2:00 PM", open: () => undefined };
  const { container } = render(<TodayRowView row={request} job="Purdue Esports" />);
  const title = container.querySelector<HTMLElement>("[data-row-title]")!;
  const line = container.querySelector<HTMLElement>("[data-row-detail]")!;
  // The words span the dot's and the fact's tracks; the title keeps clear of them, the line wraps to two lines.
  expect(title.parentElement!.className).toContain("@max-[30rem]/today:col-span-3");
  expect(title.className).toContain("@max-[30rem]/today:pe-[104px]");
  expect(line.className).toContain("@max-[30rem]/today:line-clamp-2");
  expect(line.firstElementChild!.textContent).toBe("Purdue Esports");
  // The dot and the fact stand over the title's line.
  expect(container.querySelector('[data-sector="purdue"]')!.parentElement!.className).toContain("@max-[30rem]/today:col-start-3");
  expect(container.querySelector<HTMLElement>('[id$="-when"]')!.className).toContain("@max-[30rem]/today:col-start-4");
});

it("keeps a time its verbs act on readable while they show, at the second line's end, said once at rest", () => {
  const request: TodayRow = { key: "meet:booking.asked:b1", section: "meet", sector: "purdue", title: "Intro call", detail: "A request waits for you", when: "Tue 2:00 PM", actsOn: "Tue 2:00 PM", acts: [{ label: "Decline", run: () => undefined }, { label: "Approve", run: () => undefined }], open: () => undefined };
  const { container } = render(<TodayRowView row={request} job="Purdue Esports" />);
  const held = container.querySelector<HTMLElement>("[data-when-held]")!;
  expect(held.textContent).toBe("Tue 2:00 PM");
  // Shown as the verbs are (the row's hover or keyboard focus) and out of the flow; the reader's time is this one, the
  // column's hidden from a reader, so it is read once.
  expect(held.className).toContain("hover-reveal");
  expect(held.className).toContain("opacity-0");
  expect(held.className).toContain("absolute");
  expect(held.getAttribute("aria-hidden")).toBeNull();
  expect(container.querySelector<HTMLElement>('[id$="-when"]')!.getAttribute("aria-hidden")).toBe("true");
  // The column's own time still yields to the verbs, as every row's does.
  expect(container.querySelector<HTMLElement>('[id$="-when"]')!.className).toContain("hover-yield");
  // The narrow second line keeps clear of it, with room for a date and its clock.
  expect(container.querySelector<HTMLElement>("[data-row-detail]")!.className).toContain("@max-[30rem]/today:pe-[104px]");
});

it("gives a far request's row and each of its verbs the full time, so two Approve presses on one date say their own", () => {
  const request = (id: string, actsOn: string): TodayRow => ({ key: `meet:booking.asked:${id}`, section: "meet", sector: "purdue", title: "Intro call", detail: "A request waits for you", when: "Dec 8", actsOn, acts: [{ label: "Decline", run: () => undefined }, { label: "Approve", run: () => undefined }], open: () => undefined });
  render(
    <>
      <TodayRowView row={request("b2", "Dec 8, 10:00 AM")} job="Purdue Esports" />
      <TodayRowView row={request("b3", "Dec 8, 3:30 PM")} job="Purdue Esports" />
    </>,
  );
  // Each press says the time it acts on; the column's "Dec 8" alone is never what a reader hears.
  expect(screen.getAllByRole("button", { name: "Approve" }).map((b) => b.getAttribute("aria-describedby") && document.getElementById(b.getAttribute("aria-describedby")!)!.textContent)).toEqual(["Dec 8, 10:00 AM", "Dec 8, 3:30 PM"]);
  expect(screen.getByRole("button", { name: "Approve", description: "Dec 8, 10:00 AM" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Decline", description: "Dec 8, 3:30 PM" })).toBeTruthy();
  // The row itself: its job, then the full time.
  expect(screen.getAllByRole("button", { name: "Intro call, A request waits for you" }).map((b) => b.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" "))).toEqual(["Purdue Esports Dec 8, 10:00 AM", "Purdue Esports Dec 8, 3:30 PM"]);
  expect(screen.getByRole("button", { name: "Intro call, A request waits for you", description: "Purdue Esports Dec 8, 3:30 PM" })).toBeTruthy();
});

it("draws no held time for a row whose verbs do not act on its time", () => {
  const message: TodayRow = { key: "msg:1", section: "messages", sector: "purdue", title: "Dana Reyes", detail: "Can you confirm?", when: "8:50 AM", acts: [{ label: "Reply", run: () => undefined }], open: () => undefined };
  const { container } = render(<TodayRowView row={message} job="Purdue Esports" />);
  expect(container.querySelector("[data-when-held]")).toBeNull();
});

it("keeps the narrow second line clear of a fact's own second line", () => {
  const meeting: TodayRow = { key: "event:3", section: "meetings", sector: "ref", title: "JV basketball", detail: "Harrison High School", when: "6:00 PM", whenLine: "Leave 5:10 PM", open: () => undefined };
  const { container } = render(<TodayRowView row={meeting} job="Refereeing" />);
  expect(container.querySelector<HTMLElement>("[data-row-detail]")!.className).toContain("@max-[30rem]/today:pe-[104px]");
});

it("keeps a meeting's place and people after a clash's note, the note in the failed tone, the row named by both", () => {
  const meeting: TodayRow = { key: "event:1", section: "meetings", sector: "hypixel", title: "Thumbnail review", detail: "Overlaps Staff sync", detailLate: true, detailAfter: "Studio B, with Priya Nair", open: () => undefined };
  const { container } = render(<TodayRowView row={meeting} job="Hypixel" />);
  const line = container.querySelector("[data-row-detail]")!;
  // No dot or bar between the two facts: the note is in the fault's tone, the row's own line muted, 4px after it.
  expect(line.textContent).toBe("HypixelOverlaps Staff syncStudio B, with Priya Nair");
  expect(screen.getByText("Overlaps Staff sync").className).toContain("text-destructive");
  expect(screen.getByRole("button", { name: "Thumbnail review, Overlaps Staff sync, Studio B, with Priya Nair" })).toBeTruthy();
});
