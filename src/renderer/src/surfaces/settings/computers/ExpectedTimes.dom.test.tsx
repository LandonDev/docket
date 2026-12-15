// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { EtaReport } from "@server/shared/contract-eta";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import { ExpectedTimes } from "./ExpectedTimes";
import { ACCURACY_REPORTS, BOX_REPORTS, FULL_REPORTS, MODEL_REPORTS, NOTHING_REPORTS } from "./ExpectedTimes.fixtures";

/** Expected times on a computer's page: asked once as it opens, one table of `reportTable`'s rows, a row a measure and
 *  a column a window, the 7 days then the 30; bones while the read is out; nothing at all from a computer that does
 *  not know the report. */

const asked: string[] = [];
/** A computer that answers `eta.report` with `answer`, refuses it with an error, or never answers (`undefined`). */
function hostAnswering(answer: { reports: EtaReport[] } | Error | undefined): Host {
  const request = <T,>(method: string): Promise<T> => {
    asked.push(method);
    if (answer === undefined) return new Promise<T>(() => {});
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as T);
  };
  const link = { environmentId: "env_box", connected: true, onOpen: () => () => {}, onPush: () => () => {}, request } as unknown as Link;
  return { environmentId: "env_box", link, connected: true, name: { name: "The box" } as Host["name"], may: () => true, request };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
/** The table he reads, a section a list of its rows' cells, each row "words | 7 days | 30 days": the bones' sample rows, unseen, are none. */
const drawn = (): Record<string, string[]> => {
  const table: Record<string, string[]> = {};
  for (const body of document.querySelectorAll<HTMLElement>("[data-setting='pc.times'] [data-report-section]")) {
    if (body.closest("[skullet-loading]")) continue;
    (table[body.dataset.reportSection!] ??= []).push(...[...body.querySelectorAll("tr")].map((row) => [...row.children].map((cell) => cell.textContent ?? "").join(" | ")));
  }
  return table;
};

afterEach(() => {
  cleanup();
  asked.length = 0;
});

describe("Expected times", () => {
  it("stands as its heading over bones while the computer is asked", async () => {
    render(<ExpectedTimes host={hostAnswering(undefined)} />);
    await flush();
    const section = document.querySelector("[data-setting='pc.times']")!;
    expect(section.querySelector("h2")?.textContent).toBe("Expected times");
    expect(section.querySelector("[data-region][aria-busy=true]")).toBeTruthy();
    // The bones are the section drawn from the box's sample: as many rows as land.
    expect(section.querySelectorAll("[skullet-loading] tr").length).toBe(7);
    expect(drawn()).toEqual({});
    expect(asked).toEqual(["eta.report"]);
  });

  it("is one table: a row a measure, a column a window, the 7 days then the 30", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: BOX_REPORTS })} />);
    await flush();
    expect(document.querySelectorAll("[data-setting='pc.times'] table").length).toBe(1);
    expect(drawn()).toEqual({
      // Nothing kept for a section is said once, in its rows' place, with no column named over it.
      own: ["Threads' own minutes |  | ", "No build that gave minutes for every step has finished"],
      board: ["The board's times | 7 days | 30 days", "Finished runs | 38 | 38", "Done by the time first said | 3 in 10 | 3 in 10", "Done by the time last said | 10 in 10 | 10 in 10", "In the middle a run took, of what the first time allowed | 2.9× | 2.9×"],
    });
    expect(document.querySelector("[aria-busy=true]")).toBeNull();
    // Grounded: each window's figures stand on that window's right edge, under its name, in tabular figures.
    const board = document.querySelector("[data-report-section=board]")!;
    for (const cell of board.querySelectorAll("td, th[scope=col]:not(:first-child)")) expect(cell.className, cell.textContent ?? "").toMatch(/\btext-end\b/);
    for (const cell of board.querySelectorAll("td")) expect(cell.className).toContain("tabular-nums");
    // A row's words are its header, and a section's name the header of its rows.
    expect([...board.querySelectorAll("th[scope=row]")].map((th) => th.textContent)).toEqual(["Finished runs", "Done by the time first said", "Done by the time last said", "In the middle a run took, of what the first time allowed"]);
    expect(board.querySelector("th[scope=col]")!.textContent).toBe("The board's times");
  });

  it("a model's rows stand under its name, which keeps its provider's mark and says which words asked under it", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: MODEL_REPORTS })} />);
    await flush();
    expect(drawn().own).toEqual([
      "Threads' own minutes | 7 days | 30 days",
      "Opus on Claude CodeAsked with the wording of 2026-12-07",
      "Its minutes ran | 1.4× long | 1.4× long",
      "A run took, of the minutes its thread said | 0.70× | 0.70×",
      "8 runs in 10 took | 0.50× to 3.0× | 0.50× to 3.0×",
      "Within twice the minutes said | 8 in 10 | 8 in 10",
      "Within twice after the host's correction | 8 in 10 | 8 in 10",
      "Builds that gave minutes | 4 of 5 | 4 of 5",
    ]);
    expect(drawn().host).toEqual(["The host | 7 days | 30 days", "Starts a day | 4.0 | 4.0"]);
    const model = document.querySelector("[data-report-model]")!;
    expect(model.querySelector("img, svg")).toBeTruthy();
    // The mark, then the name; the note under the name on the name's own edge.
    const [mark, name, note] = [...model.querySelector("th > span")!.children];
    expect(mark.matches("img, svg")).toBe(true);
    expect(name.textContent).toBe("Opus on Claude Code");
    expect(note.textContent).toBe("Asked with the wording of 2026-12-07");
    expect(note.className).toContain("col-start-2");
  });

  it("says None in a window that kept nothing for a row, and what a window could not say under the rows", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: FULL_REPORTS })} />);
    await flush();
    const table = drawn();
    expect(Object.keys(table)).toEqual(["own", "board", "restate", "percent", "host"]);
    expect(table.own).toContain("Builds that gave minutes | None | 0 of 9");
    expect(table.restate).toContain("Answered with minutes | 2 of 3 | 2 of 3");
    expect(table.restate).toContain("Times asked about its minutes | None | 4");
    expect(table.percent).toContain("Said near 50%, truly through in the middle | None | 55%");
    expect(table.percent).toContain("Said near 50%, 8 looks in 10 between | None | 25% to 85%");
    // Each model's rows are a row group of their own under its name: a figure is said with its own model and no other.
    const models = [...document.querySelectorAll<HTMLElement>("tbody[data-report-model][data-report-section=own]")];
    expect(models.map((body) => body.querySelector("th[scope=rowgroup]")!.textContent)).toEqual(["Opus on Claude CodeAsked with the wording of 2026-12-07", "GPT on CodexAsked with the wording of 2026-12-08"]);
    expect(models.map((body) => body.querySelectorAll("th[scope=rowgroup]").length)).toEqual([1, 1]);
    expect([...models[1].querySelectorAll("th[scope=row]")].map((th) => th.textContent)).toEqual(["Builds that gave minutes"]);
    expect(table.percent).toContain("Off by, in the middle | 16 points | 13 points");
    expect(table.percent.at(-1)).toBe("7 days: too few looks near 25, 50 or 75 to say where a thread truly was.");
    // "None" is in the muted ink: it is no figure.
    const none = [...document.querySelectorAll("[data-report-section=own] td")].find((td) => td.textContent === "None")!;
    expect(none.className).toContain("text-muted-foreground");
  });

  it("says nothing kept once a section, and nothing more", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: NOTHING_REPORTS })} />);
    await flush();
    expect(drawn()).toEqual({
      own: ["Threads' own minutes |  | ", "No build that gave minutes for every step has finished"],
      board: ["The board's times |  | ", "No run with a kept time has finished"],
    });
  });

  it("draws no section for a computer that answers an error", async () => {
    const { container } = render(<ExpectedTimes host={hostAnswering(new Error("unknown method: eta.report"))} />);
    await flush();
    expect(container.innerHTML).toBe("");
  });

  it("draws no section for an answer with no window in it, and asks the computer once", async () => {
    const { container } = render(<ExpectedTimes host={hostAnswering({ reports: [] })} />);
    await flush();
    expect(container.innerHTML).toBe("");
    expect(asked).toEqual(["eta.report"]);
  });
});

it("separates absolute error from on-time rate and discloses effort and version", async () => {
  const v = render(<ExpectedTimes host={hostAnswering({ reports: ACCURACY_REPORTS })} />);
  await flush();
  expect(drawn().accuracy).toContain("Last forecast miss | 11.9 min | 11.9 min");
  expect(drawn().accuracy).toContain("Within 10 min of last forecast | 47% | 47%");
  expect(drawn().accuracy).toContain("Done by last forecast | 89% | 89%");
  expect(drawn().accuracy).toContain("Progress miss at 50% | 12 pt (245) | 12 pt (245)");
  const toggle = v.getByRole("button", { name: "By model and effort" });
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(drawn().tiers).toContain("GPT 6.3 Astra · High");
});
