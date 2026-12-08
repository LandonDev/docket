// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { EtaReport } from "@server/shared/contract-eta";
import { reportWords } from "@server/shared/etaReportWords";
import type { Link } from "../../../lib/connection";
import type { Host } from "../parts/hostRpc";
import { ExpectedTimes } from "./ExpectedTimes";
import { BOX_REPORTS, MODEL_REPORTS, NOTHING_REPORTS } from "./ExpectedTimes.fixtures";

/** Expected times on a computer's page: asked once as it opens, the lines `reportWords` says and no other, the 7 days
 *  then the 30; bones while the read is out; nothing at all from a computer that does not know the report. */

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
/** The lines he reads: the bones' sample rows, unseen, are none. */
const lines = (): string[] =>
  [...document.querySelectorAll("[data-setting='pc.times'] [data-slot=page-row]")].filter((row) => !row.closest("[skullet-loading]")).map((row) => row.textContent ?? "");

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
    // The bones are the section drawn from the box's sample: as many lines as land.
    expect(section.querySelectorAll("[skullet-loading] [data-slot=page-row]").length).toBe(4);
    expect(lines()).toEqual([]);
    expect(asked).toEqual(["eta.report"]);
  });

  it("says exactly the lines reportWords makes, the 7 days then the 30", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: BOX_REPORTS })} />);
    await flush();
    expect(lines()).toEqual([...reportWords(BOX_REPORTS[0]), ...reportWords(BOX_REPORTS[1])]);
    expect(lines()).toEqual([
      "Threads' own minutes, the last 7 days: no build that gave minutes for every step has finished.",
      "The board's times, the last 7 days: 38 finished runs. Done by the time first said 3 times in 10, by the time last said 10 times in 10; in the middle a run took 2.9 times what the first time allowed.",
      "Threads' own minutes, the last 30 days: no build that gave minutes for every step has finished.",
      "The board's times, the last 30 days: 38 finished runs. Done by the time first said 3 times in 10, by the time last said 10 times in 10; in the middle a run took 2.9 times what the first time allowed.",
    ]);
    expect(document.querySelector("[aria-busy=true]")).toBeNull();
    cleanup();
    render(<ExpectedTimes host={hostAnswering({ reports: MODEL_REPORTS })} />);
    await flush();
    expect(lines()).toEqual(MODEL_REPORTS.flatMap(reportWords));
  });

  it("says nothing kept in the two plain lines, and nothing more", async () => {
    render(<ExpectedTimes host={hostAnswering({ reports: NOTHING_REPORTS })} />);
    await flush();
    expect(lines()).toEqual([
      "Threads' own minutes, the last 7 days: no build that gave minutes for every step has finished.",
      "The board's times, the last 7 days: no run with a kept time has finished.",
      "Threads' own minutes, the last 30 days: no build that gave minutes for every step has finished.",
      "The board's times, the last 30 days: no run with a kept time has finished.",
    ]);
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
