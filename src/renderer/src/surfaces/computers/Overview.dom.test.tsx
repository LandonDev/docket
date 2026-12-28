// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BOX_CALM, MAC_CALM } from "./LoadSection.fixtures";
import { OverviewPage, overviewFacts, vmFacts, type OverviewHost } from "./Overview";

/**
 * Overview (docs/DESIGN.md "Computers", "Overview"): a computer's name line, its one sentence of facts and Load's two
 * meters; an offline computer keeps its name and sentence and draws no meters; the Windows VM under the box.
 */

afterEach(cleanup);

const time = () => "9:14 AM";
const online = { is: "online" } as const;

describe("the sentence under a computer's name", () => {
  it("says whose it is, its state when not plain online, what it runs, and how far the box is behind", () => {
    const state = (o: object = {}) => ({ name: "Mac mini", own: false, link: online, ...o });
    const threads = { at: 1, running: 3, waiting: 2, cap: 8, free: 5 };
    // all is well with another computer: it says what it runs, and nothing of its state
    expect(overviewFacts({ own: false, state: state({ threads }), load: "ok" })).toEqual(["3 of 8 threads running, 2 waiting"]);
    // his own leads with what this window calls it
    expect(overviewFacts({ own: true, platform: "darwin", state: state({ own: true }), load: "ok" })).toEqual(["This Mac"]);
    expect(overviewFacts({ own: true, platform: "win32", state: state({ own: true }), load: "ok" })).toEqual(["This PC"]);
    // he is at another computer
    expect(overviewFacts({ own: false, state: state({ at: true }), load: "ok" })).toEqual(["In use"]);
    // a link whose answers are late says so, as the retired Hosts row did; never past a state that is not online
    expect(overviewFacts({ own: false, state: state({ at: true }), load: "ok", slow: true })).toEqual(["Slow to answer", "In use"]);
    expect(overviewFacts({ own: false, state: state({ link: { is: "asleep" } }), load: "out", slow: true })).toEqual(["Asleep"]);
    // not plain online: the one state's words, since when where known
    expect(overviewFacts({ own: false, state: state({ link: { is: "offline", since: 1 } }), load: "out", time })).toEqual(["Offline since 9:14 AM"]);
    expect(overviewFacts({ own: false, state: state({ link: { is: "asleep" } }), load: "out" })).toEqual(["Asleep"]);
    expect(overviewFacts({ own: false, state: state({ link: { is: "refused" } }), load: "out" })).toEqual(["Signed out"]);
    expect(overviewFacts({ own: false, state: null, load: "out" })).toEqual(["Offline"]);
    // the box behind master
    expect(overviewFacts({ own: false, state: state({ name: "The box" }), load: "ok", behind: 2 })).toEqual(["2 releases behind"]);
    expect(overviewFacts({ own: false, state: state(), load: "ok", behind: 1 })).toEqual(["1 release behind"]);
    expect(overviewFacts({ own: false, state: state(), load: "ok", behind: 0 })).toEqual([]);
    // a computer being set up says how far, before what it runs
    expect(overviewFacts({ own: false, state: state({ threads }), load: "ok", setup: "Setting up, 7 of 12" })).toEqual(["Setting up, 7 of 12", "3 of 8 threads running, 2 waiting"]);
    // held back from new starts, and its disk
    expect(overviewFacts({ own: false, state: state({ threads }), load: "ok", held: true, disk: "812 GB free" })).toEqual(["No new threads", "3 of 8 threads running, 2 waiting", "812 GB free"]);
    // a read that failed on an open link stays its own state
    expect(overviewFacts({ own: false, state: state(), load: "silent" })).toEqual(["Did not answer"]);
    expect(overviewFacts({ own: false, state: state(), load: "old" })).toEqual(["Update Docket here to see its load"]);
  });

  it("says the Windows VM's state in the keeper's words", () => {
    expect(vmFacts({ state: "asleep" })).toEqual(["Asleep"]);
    expect(vmFacts({ state: "awake" })).toEqual(["Awake"]);
    expect(vmFacts({ state: "none" })).toEqual(["Not set up"]);
  });
});

const BOX: OverviewHost = { id: "env_box", name: "The box", platform: "linux", state: "ok", load: BOX_CALM, facts: ["3 of 8 threads running", "2 releases behind"] };
const MAC: OverviewHost = { id: "local", name: "MacBook", platform: "darwin", state: "ok", load: MAC_CALM, facts: ["This Mac"], end: "Update ready" };
const MINI: OverviewHost = { id: "env_mini", name: "Mac mini", platform: "darwin", state: "out", facts: ["Asleep"] };

describe("a computer's block", () => {
  it("draws its name, its sentence and two meters, in the order given", () => {
    const { container } = render(<OverviewPage hosts={[MAC, BOX, MINI]} />);
    expect([...container.querySelectorAll("[data-overview-host]")].map((el) => el.getAttribute("data-overview-host"))).toEqual(["local", "env_box", "env_mini"]);
    const box = container.querySelector('[data-overview-host="env_box"]')!;
    expect(box.textContent).toContain("The box");
    expect(box.querySelector("[data-bar-sentence]")?.textContent).toBe("3 of 8 threads running2 releases behind");
    expect(box.querySelectorAll("[role=meter]")).toHaveLength(2);
  });

  it("says Update ready at the name line's end only when one is", () => {
    const { container } = render(<OverviewPage hosts={[MAC, BOX]} />);
    expect(container.querySelector('[data-overview-host="local"]')?.textContent).toContain("Update ready");
    expect(container.querySelector('[data-overview-host="env_box"]')?.textContent).not.toContain("Update ready");
  });

  it("keeps an offline computer's name and sentence and draws no meters", () => {
    const { container } = render(<OverviewPage hosts={[MINI]} />);
    const mini = container.querySelector('[data-overview-host="env_mini"]')!;
    expect(mini.textContent).toBe("Mac miniAsleep");
    expect(mini.querySelector("[role=meter]")).toBeNull();
  });

  it("opens a computer's page from its whole name line", () => {
    const onOpen = vi.fn();
    render(<OverviewPage hosts={[BOX]} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /The box/ }));
    expect(onOpen).toHaveBeenCalledWith(BOX);
  });

  it("waits in bones under its own name before its first answer", () => {
    const { container } = render(<OverviewPage hosts={[{ ...BOX, state: "waiting", load: undefined }]} />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("puts the Windows VM under the box that holds it, with no meters, its line a press to its page", () => {
    const onOpenVm = vi.fn();
    const { container } = render(<OverviewPage hosts={[{ ...BOX, vm: { facts: ["Asleep"] } }, MAC]} onOpenVm={onOpenVm} />);
    const vm = container.querySelector('[data-overview-vm="env_box"]')!;
    expect(vm.textContent).toBe("Windows VMAsleep");
    expect(vm.querySelector("[role=meter]")).toBeNull();
    // right under the box, before the next computer
    const order = [...container.querySelectorAll("[data-overview-host], [data-overview-vm]")].map((el) => el.getAttribute("data-overview-host") ?? "vm");
    expect(order).toEqual(["env_box", "vm", "local"]);
    fireEvent.click(screen.getByRole("button", { name: /Windows VM/ }));
    expect(onOpenVm).toHaveBeenCalledWith("env_box");
  });
});
