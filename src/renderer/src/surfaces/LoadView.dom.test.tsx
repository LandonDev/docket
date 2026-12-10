// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { resetHostFactsForTest, takeAnswer, takeOwn, useInHisOrder } from "../lib/hostFacts";
import { LOAD_SHOWN, LoadPage, limitWords, linesOf, type LoadHost } from "./LoadView";
import fixtures, { BOX_CALM, BOX_TIGHT, MAC_CALM, PC } from "./LoadView.fixtures";

/**
 * The Load page (docs/agents/host-load.md "The page"): each computer's two meters with Docket's part inside, its
 * biggest costs worst first, a press on a thread's row, and what a computer with no reading says.
 */

afterEach(() => {
  cleanup();
  resetHostFactsForTest();
});

const box = (load = BOX_TIGHT): LoadHost => ({ id: "env_box", name: { name: "The box", own: false }, state: "ok", load });
const draw = (hosts: LoadHost[], show: "costs" | "threads" | "batches" = "costs") => {
  const onOpenThread = vi.fn();
  const onShow = vi.fn();
  const view = render(<LoadPage hosts={hosts} show={show} onShow={onShow} onOpenThread={onOpenThread} />);
  return { ...view, onOpenThread, onShow };
};
const meter = (container: HTMLElement, label: string): HTMLElement => container.querySelector(`[data-load-meter="${label}"]`) ?? container.querySelector(`[data-load-meter="${label} limit"]`)!;
const fill = (el: HTMLElement, which: string): string => (el.querySelector(`[data-load-fill=${which}]`) as HTMLElement).style.transform;

describe("a computer's meters", () => {
  it("say what is in use of the whole, with Docket's part inside it", () => {
    const { container } = draw([box(BOX_CALM)]);
    const cpu = meter(container, "CPU");
    expect(cpu.textContent).toContain("2.9 of 32 cores");
    expect(cpu.textContent).toContain("Docket 2.1 cores");
    // 2.9 of 32 in use, 2.1 of 32 Docket's: each fill slid from the left by what it lacks.
    expect(fill(cpu, "used")).toBe("translateX(-90.94%)");
    expect(fill(cpu, "docket")).toBe("translateX(-93.44%)");
    const memory = meter(container, "Memory");
    // Under a limit the whole is the limit, not the machine.
    expect(memory.textContent).toContain("27 of 90 GB");
    expect(memory.textContent).toContain("Docket 24 GB");
    expect(memory.textContent).toContain("Memory limit");
    expect(memory.querySelector("[role=meter]")?.getAttribute("aria-label")).toBe("Memory limit: 27 of 90 GB in use, Docket 24 GB");
    expect(container.querySelector("[data-load-tight]")).toBeNull();
  });

  it("say a tight computer in plain words, once, and turn its meters to warning ink", () => {
    const { container } = draw([box()]);
    // The figures stand in the meter under the words: they are not said twice.
    expect([...container.querySelectorAll("[data-load-tight]")].map((p) => p.textContent)).toEqual(["Memory limit nearly reached", "CPU overloaded"]);
    expect(container.textContent?.match(/84 of 90 GB/g)).toHaveLength(1);
    expect(meter(container, "Memory").querySelector("[data-load-fill=docket]")?.className).toContain("bg-warning");
    expect(meter(container, "CPU").querySelector("[data-load-fill=docket]")?.className).toContain("bg-warning");
  });

  it("never draw Docket's part past what is in use", () => {
    const over = { ...BOX_CALM, docket: { cpu: 9, memory: BOX_CALM.docket.memory } };
    const { container } = draw([box(over)]);
    expect(fill(meter(container, "CPU"), "docket")).toBe(fill(meter(container, "CPU"), "used"));
  });

  it("say so where Docket's cores cannot be measured, with no dot for a fill that is not drawn", () => {
    const { container } = draw([{ id: "pc", name: { name: "PURDUE-LT", own: false }, state: "ok", load: PC }]);
    expect(meter(container, "CPU").textContent).toContain("Docket's CPU not measured here");
    expect(meter(container, "CPU").querySelector("[data-load-fill=docket]")).toBeNull();
    expect(meter(container, "CPU").querySelector(".rounded-full.absolute.-start-3")).toBeNull();
    // A cost with no cores to say reads a dash, never a zero.
    expect(container.querySelector('[data-load-line="Docket itself"]')?.textContent).toContain("–");
  });

  it("explain a limit behind the memory figure", () => {
    expect(limitWords(BOX_TIGHT)).toBe("The limit Docket's programs run under. The whole machine: 92 of 123 GB. 6,574 of 16,000 process slots.");
    expect(limitWords(MAC_CALM)).toBeNull();
  });
});

describe("the list under a computer", () => {
  it("shows the few worst costs with whose each is, and the rest behind one press", () => {
    const { container } = draw([box()]);
    const names = (): string[] => [...container.querySelectorAll("[data-load-line]")].map((li) => li.getAttribute("data-load-line")!);
    // Worst first by the host's weight: the Java build's ten cores before any machine's memory.
    expect(names()).toEqual(["Java build", "Typecheck", "Typecheck", "MCP servers", "Windows VM"]);
    expect(names()).toHaveLength(LOAD_SHOWN);
    expect(container.querySelector('[data-load-line="Java build"]')?.textContent).toContain("Fix the mine reset timer, in Cosmic bugs, week 49");
    expect(container.querySelector('[data-load-line="MCP servers"]')?.textContent).toContain("33 threads");
    fireEvent.click(screen.getByRole("button", { name: "Show all 11" }));
    expect(names()).toHaveLength(11);
    expect(container.querySelector('[data-load-line="Other programs"]')?.textContent).toContain("Not Docket's");
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(names()).toHaveLength(LOAD_SHOWN);
  });

  it("writes an idle row's cores in tenths, so its digit stands under the others' and the page keeps its edge at its least", () => {
    const idle = { ...BOX_CALM, costs: [{ name: "Idle helper", kind: "helper" as const, cpu: 0, memory: 1024 ** 3, threads: 1 }] };
    const { container } = draw([box(idle)]);
    const cells = container.querySelector('[data-load-line="Idle helper"]')!.querySelectorAll(".text-end");
    expect(cells[0].textContent).toBe("0.0");
    // At its least the page keeps 16px from the window's edge, so a meter key's dot (12px into the gutter) never meets it.
    expect(container.querySelector("[data-load-scroll] > div")?.className).toContain("@max-[30rem]/load:px-4");
  });

  it("shows one row past the few and no press for it", () => {
    const { container } = draw([box(BOX_CALM)]);
    expect(container.querySelectorAll("[data-load-line]")).toHaveLength(6);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("opens a thread's row on its own host, its name its figures too, and only a thread's row is a button", () => {
    const { container, onOpenThread } = draw([box()]);
    const row = screen.getByRole("button", { name: /Java build.*Fix the mine reset timer, in Cosmic bugs, week 49.*9\.8.*16 GB/ });
    expect(row.textContent?.startsWith("Open ")).toBe(true);
    fireEvent.click(row);
    expect(onOpenThread).toHaveBeenCalledWith("t-mine", "env_box");
    expect(container.querySelector('[data-load-line="MCP servers"] button')).toBeNull();
  });

  it("is each thread's whole cost, or each batch's, by the page's one choice", () => {
    expect(linesOf(BOX_TIGHT, "threads")[0]).toMatchObject({ name: "Fix the mine reset timer", under: "Cosmic bugs, week 49", threadId: "t-mine" });
    expect(linesOf(BOX_TIGHT, "batches").map((line) => [line.name, line.under, line.threadId])).toEqual([
      ["Docket Philosophy", "24 threads", "m-dp"],
      ["Cosmic bugs, week 49", "3 threads", "m-cosmic"],
    ]);
    const { onShow, onOpenThread } = draw([box()], "batches");
    fireEvent.click(screen.getByRole("button", { name: /Docket Philosophy.*24 threads/ }));
    expect(onOpenThread).toHaveBeenCalledWith("m-dp", "env_box");
    fireEvent.click(screen.getByRole("button", { name: "Threads" }));
    expect(onShow).toHaveBeenCalledWith("threads");
  });

  it("says so when nothing of the kind runs there", () => {
    const { container } = draw([{ id: "local", name: { name: "MacBook Pro", own: true }, state: "ok", load: MAC_CALM }], "batches");
    expect(container.textContent).toContain("No batch is running here");
  });
});

describe("a computer with no reading", () => {
  const named = (state: LoadHost["state"]): LoadHost => ({ id: "env_box", name: { name: "The box", own: false }, state });

  it("says why in one line and draws no meter", () => {
    for (const [state, words] of [["out", "Out of reach"], ["old", "Update Docket here to see its load"], ["silent", "Did not answer"]] as const) {
      const { container } = draw([named(state)]);
      expect(container.querySelector("[data-load-away]")?.textContent).toBe(words);
      expect(container.querySelector("[data-load-meter]")).toBeNull();
      cleanup();
    }
  });

  it("waits in its own place under its own name from the first frame, so the page never grows from one sample computer (R1-O6)", () => {
    const waiting = (id: string, name: string): LoadHost => ({ id, name: { name, own: false }, state: "waiting" });
    const { container, rerender } = draw([waiting("env_box", "The box"), waiting("pc", "PURDUE-LT")]);
    const regions = () => [...container.querySelectorAll("[data-region]")];
    expect(regions()).toHaveLength(2);
    expect(regions().map((r) => r.hasAttribute("data-bones"))).toEqual([true, true]);
    // Each wait is drawn under the computer's own name, as it is.
    expect(regions().map((r) => r.querySelector("[skullet-loading] h2[skullet-own]")?.textContent)).toEqual(["The box", "PURDUE-LT"]);
    rerender(<LoadPage hosts={[box(BOX_CALM), waiting("pc", "PURDUE-LT")]} show="costs" onShow={() => {}} onOpenThread={() => {}} />);
    expect(regions()).toHaveLength(2);
    expect(regions()[0]!.getAttribute("aria-busy")).toBeNull();
    expect(regions()[1]!.getAttribute("aria-busy")).toBe("true");
  });

  it("stands beside the computers that answered", () => {
    const { container } = draw([box(BOX_CALM), { id: "pc", name: { name: "PURDUE-LT", own: false }, state: "out" }]);
    expect([...container.querySelectorAll("[data-load-host]")].map((s) => s.getAttribute("data-load-host"))).toEqual(["env_box", "pc"]);
    expect(container.querySelectorAll("[data-load-meter]")).toHaveLength(2);
  });
});

describe("a computer whose processes could not be read", () => {
  it("keeps its meters and says the one cause once, in the list's place", () => {
    const blind = { ...MAC_CALM, docket: { cpu: null, memory: null }, breakdown: false, costs: [], threads: [] };
    const { container } = draw([{ id: "local", name: { name: "MacBook Pro", own: true }, state: "ok", load: blind }]);
    expect(container.querySelectorAll("[data-load-meter]")).toHaveLength(2);
    // The meters add no key line of their own: "not measured here" twice and the list's line would be one cause thrice.
    expect(container.textContent).not.toContain("not measured here");
    expect(meter(container, "Memory").querySelector("[role=meter]")?.getAttribute("aria-label")).toBe("Memory: 27 of 64 GB in use");
    expect(container.querySelector("[data-load-blind]")?.textContent).toBe("Could not read what is running here");
    expect(container.querySelector("[data-load-line]")).toBeNull();
    // The page names machines, not this window: no "this Mac" beside the name.
    expect(container.querySelector("h2")?.textContent).toBe("MacBook Pro");
  });
});

describe("a computer's threads", () => {
  const threads = { at: 1, running: 3, waiting: 2, cap: 8, free: 5 };

  it("are one line under its name, from the facts it pushed", () => {
    const { container } = draw([box()]);
    expect(container.querySelector("[data-load-threads]")).toBeNull();
    act(() => takeOwn("env_box", { environmentId: "env_box", facts: { threads } }));
    const line = container.querySelector("[data-load-threads]");
    expect(line?.textContent).toBe("3 of 8 threads running, 2 waiting");
    expect(line?.previousElementSibling?.tagName).toBe("H2");
  });

  it("take an answer in place of what was kept, and a push part by part", () => {
    const own = (facts: object) => ({ hosts: [{ environmentId: "env_box", name: "The box", platform: "linux" as const, link: "up" as const, since: 1, screen: "unlocked" as const, power: "awake" as const, lastSeenAt: 1, build: null, own: true as const, facts }], order: [] });
    const { container } = draw([box()]);
    act(() => takeOwn("env_box", { environmentId: "env_box", facts: { threads } }));
    act(() => takeAnswer("env_box", own({ threads: { ...threads, at: 0, running: 1 } })));
    expect(container.querySelector("[data-load-threads]")?.textContent).toBe("1 of 8 threads running, 2 waiting");
    act(() => takeAnswer("env_box", own({})));
    expect(container.querySelector("[data-load-threads]")).toBeNull();
  });

  it("say nothing for a computer out of reach", () => {
    takeOwn("env_box", { environmentId: "env_box", facts: { threads } });
    const { container } = draw([{ id: "env_box", name: { name: "The box", own: false }, state: "out" }]);
    expect(container.querySelector("[data-load-threads]")).toBeNull();
  });

  it("put the computers in his order, by each link's own id, the ones he has not placed last", () => {
    const hosts = [{ id: "local" }, { id: "box" }, { id: "pc" }];
    const { result } = renderHook(() => useInHisOrder(hosts));
    expect(result.current.map((h) => h.id)).toEqual(["local", "box", "pc"]);
    act(() => {
      takeOwn("local", { environmentId: "env_mac", facts: {} });
      takeAnswer("box", { hosts: [{ environmentId: "env_box", name: "The box", platform: "linux", link: "up", since: 1, screen: "unlocked", power: "awake", lastSeenAt: 1, build: null, own: true, facts: {} }], order: ["env_box", "env_mac"] });
    });
    expect(result.current.map((h) => h.id)).toEqual(["box", "local", "pc"]);
    // This Mac's own answer comes after: the box's order still wins, so it never flips with which link spoke last.
    act(() => takeAnswer("local", { hosts: [], order: ["env_mac", "env_box"] }));
    expect(result.current.map((h) => h.id)).toEqual(["box", "local", "pc"]);
    // Two linked computers with an order: the first by link id, whichever answered first.
    act(() => takeAnswer("a-pc", { hosts: [], order: ["env_mac"] }));
    expect(result.current.map((h) => h.id)).toEqual(["local", "box", "pc"]);
  });
});

describe("the list's choice", () => {
  it("folds again when the view changes", () => {
    const { container, rerender } = draw([box()]);
    fireEvent.click(screen.getByRole("button", { name: "Show all 11" }));
    expect(container.querySelectorAll("[data-load-line]")).toHaveLength(11);
    rerender(<LoadPage hosts={[box()]} show="threads" onShow={vi.fn()} onOpenThread={vi.fn()} />);
    rerender(<LoadPage hosts={[box()]} show="costs" onShow={vi.fn()} onOpenThread={vi.fn()} />);
    expect(container.querySelectorAll("[data-load-line]")).toHaveLength(LOAD_SHOWN);
  });
});

describe("the fixtures", () => {
  it("draw, each one", () => {
    for (const fixture of fixtures) {
      const { container } = render(<LoadPage {...fixture.props} />);
      expect(container.querySelector("[data-load-scroll]"), fixture.name).not.toBeNull();
      cleanup();
    }
  });
});
