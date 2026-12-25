// @vitest-environment jsdom
/**
 * Her options row: the master's composer row and model picker, Claude's models alone, the same Effort, Context and
 * Speed rows, and Follow the master in the picker's foot. Each choice goes to `sister.model` as one pick; a refused
 * pick goes back and says why.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { SisterView } from "@shared/contract-sister";
import type { SisterPick } from "@shared/sister";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { warmMenus } from "../../../chrome/menuRows";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { resetHarnessModelOverlays, saveModelPickerTab, setHarnessModels } from "../../../lib/models";
import { agentModelsFor } from "../../../lib/tcserver/catalog";
import type { ModelInfo } from "../../../lib/tcserver/types";
import { menuChunk, selectChunk } from "../../../surfaces/chunks";
import { omitOf, pickOf, SisterOptions, usageOf, valuesOf, type CompactCall } from "./SisterOptions";
import type { SisterMeter } from "@shared/contract-sister";
import { tooltipChunk, warmTooltips } from "../../../components/ui/tooltip";

const h = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("../../../components/ui/toaster", async (original) => ({ ...(await original<typeof import("../../../components/ui/toaster")>()), loadToast: async () => h.toast }));
vi.mock("../../../lib/harness/availability", () => ({
  harnessUnavailableHint: () => "Not installed",
  hasProbedHarnessAvailability: () => true,
  isHarnessAvailable: () => true,
  probeHarnessAvailability: () => Promise.resolve(),
  subscribeHarnessAvailability: () => () => {},
  getHarnessAvailabilitySnapshot: () => 0,
}));
vi.mock("../../../lib/harness/registry", () => ({ refreshHarnessCatalogs: () => Promise.resolve(true) }));
// Her meter's breakdown is read by her master's id over her own call (`sister.context`).
const link = vi.hoisted(() => ({ request: vi.fn(async (_method: string, _params: unknown): Promise<unknown> => null) }));
vi.mock("../../../lib/connection", () => ({ registry: { primaryEnvironmentId: "env", link: () => link, onLink: () => () => {} } }));

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as ModelInfo["reasoning"];
const MODELS: ModelInfo[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", reasoning: EFFORTS, defaultReasoning: "high", context: 1_000_000 },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", reasoning: EFFORTS, defaultReasoning: "high", context: 1_000_000, speedTiers: ["fast"] },
];

type Runs = Pick<SisterView, "pick" | "runsOn">;
const following: Runs = { pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false } };

beforeAll(async () => {
  await menuChunk.load();
  await selectChunk.load();
  warmMenus();
});
beforeEach(() => {
  localStorage.clear();
  resetHarnessModelOverlays();
  setHarnessModels("claude", agentModelsFor({ id: "claude", label: "Claude", defaultModel: MODELS[0].id, models: MODELS }), MODELS[0].id, "env");
  saveModelPickerTab("claude");
  h.toast.error.mockClear();
});
afterEach(cleanup);

function draw(view: Runs, call = vi.fn(async (_env: string, _master: string, _pick: SisterPick) => ({ ok: true }))) {
  const r = render(
    <TooltipProvider>
      <SisterOptions view={view} masterId="m1" environmentId="env" call={call} />
    </TooltipProvider>,
  );
  return { call, rerender: (next: Runs) => r.rerender(<TooltipProvider><SisterOptions view={next} masterId="m1" environmentId="env" call={call} /></TooltipProvider>) };
}

async function openPicker(name: RegExp) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name })));
  return screen.getByRole("dialog", { name: "Model picker" });
}

async function choose(menu: HTMLElement, select: string, option: string) {
  await act(async () => fireEvent.click(within(menu).getByRole("combobox", { name: select })));
  const row = screen.getByRole("option", { name: option, exact: true });
  await act(async () => {
    fireEvent.pointerDown(row, { pointerType: "mouse" });
    fireEvent.mouseDown(row);
    fireEvent.pointerUp(row, { pointerType: "mouse" });
    fireEvent.mouseUp(row);
    fireEvent.click(row);
  });
}

it("is the master's row: the model and effort on the button, Answers only in the mode's seat", () => {
  draw(following);
  const button = screen.getByRole("button", { name: "Claude Opus 5.5, High effort" });
  expect(button.textContent).toContain("Opus 5.5");
  // The master's ⌘. opens the master's picker: hers claims no shortcut.
  expect(button.getAttribute("aria-keyshortcuts")).toBeNull();
  // Under 20rem the words give way to the lock, and are still read aloud.
  expect(screen.getByText("Answers only").className).toContain("@max-[20rem]/composer-bar:sr-only");
  expect(screen.queryByRole("button", { name: /access/i })).toBeNull();
});

it("the picker holds Claude's models, Effort and Context, and Follow the master on while she follows", async () => {
  draw(following);
  const menu = await openPicker(/Opus 5\.5/);
  expect(within(menu).getByRole("option", { name: /Fable 5\.2/ })).toBeTruthy();
  expect(within(menu).queryByRole("tab", { name: /Codex/ })).toBeNull();
  expect(within(menu).getByRole("combobox", { name: "Effort" }).textContent).toContain("High");
  expect(within(menu).getByRole("combobox", { name: "Context" })).toBeTruthy();
  expect(within(menu).queryByRole("combobox", { name: "Speed" })).toBeNull();
  expect((within(menu).getByRole("switch", { name: "Follow the master" }) as HTMLElement).getAttribute("aria-checked")).toBe("true");
});

it("a model picked carries the effort and window it can keep, and Speed shows for a model with fast mode", async () => {
  const { call, rerender } = draw(following);
  let menu = await openPicker(/Opus 5\.5/);
  await act(async () => fireEvent.click(within(menu).getByRole("option", { name: /Fable 5\.2/ })));
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: false, model: "claude-fable-5-2", reasoning: "high", context1m: false, fast: false });
  // The host's answer is her new view; the picker reads it.
  rerender({ pick: call.mock.lastCall![2], runsOn: { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: false, fast: false } });
  menu = screen.queryByRole("dialog", { name: "Model picker" }) ?? (await openPicker(/Fable 5\.2/));
  expect(within(menu).getByRole("combobox", { name: "Speed" })).toBeTruthy();
  expect((within(menu).getByRole("switch", { name: "Follow the master" }) as HTMLElement).getAttribute("aria-checked")).toBe("false");
});

it("each row of the picker is one pick: effort, the 1M window and fast mode", async () => {
  const fable: Runs = { pick: { same: false, model: "claude-fable-5-2", reasoning: "high" }, runsOn: { provider: "claude", model: "claude-fable-5-2", reasoning: "high", context1m: false, fast: false } };
  const { call } = draw(fable);
  let menu = await openPicker(/Fable 5\.2/);
  await choose(menu, "Effort", "Max");
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: false, model: "claude-fable-5-2", reasoning: "max", context1m: false, fast: false });
  menu = screen.queryByRole("dialog", { name: "Model picker" }) ?? (await openPicker(/Fable 5\.2/));
  await choose(menu, "Context", "1M");
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: false, model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: false });
  menu = screen.queryByRole("dialog", { name: "Model picker" }) ?? (await openPicker(/Fable 5\.2/));
  await choose(menu, "Speed", "Fast");
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: false, model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: true });
});

it("Follow the master turns off to the model she runs on, and on to the master's", async () => {
  const { call, rerender } = draw(following);
  const menu = await openPicker(/Opus 5\.5/);
  await act(async () => fireEvent.click(within(menu).getByRole("switch", { name: "Follow the master" })));
  expect(call).toHaveBeenLastCalledWith("env", "m1", pickOf("claude-opus-5-5", valuesOf(following.runsOn)));
  rerender({ pick: call.mock.lastCall![2], runsOn: following.runsOn });
  await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Follow the master" })));
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: true });
});

it("a pick the host refuses goes back and says why", async () => {
  const call = vi.fn(async () => {
    throw new Error("Claude Opus 5.5 has no fast mode.");
  });
  draw(following, call);
  const menu = await openPicker(/Opus 5\.5/);
  await choose(menu, "Effort", "Low");
  await act(async () => {});
  expect(h.toast.error).toHaveBeenCalledWith("Her model did not change", { description: "Claude Opus 5.5 has no fast mode." });
  expect(screen.getByRole("button", { name: "Claude Opus 5.5, High effort" })).toBeTruthy();
});

it("a refusal of an earlier pick leaves a later one in flight shown", async () => {
  let refuse!: (err: Error) => void;
  const call = vi
    .fn(async (_env: string, _master: string, _pick: SisterPick): Promise<unknown> => ({ ok: true }))
    .mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
    .mockImplementationOnce(() => new Promise(() => {}));
  draw(following, call);
  let menu = await openPicker(/Opus 5\.5/);
  await choose(menu, "Effort", "Low");
  menu = screen.queryByRole("dialog", { name: "Model picker" }) ?? (await openPicker(/Opus 5\.5/));
  await choose(menu, "Effort", "Max");
  await act(async () => refuse(new Error("No.")));
  expect(h.toast.error).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Claude Opus 5.5, Max effort" })).toBeTruthy();
});

it("a host that names no window or speed is offered neither: its pick asks for the model and effort alone", async () => {
  const older = { pick: { same: false, model: "claude-fable-5-2", reasoning: "high" }, runsOn: { provider: "claude", model: "claude-fable-5-2", reasoning: "high" } } as unknown as Runs;
  expect(omitOf(older.runsOn)).toEqual(["context", "fast", "ultrafast"]);
  expect(omitOf(following.runsOn)).toEqual([]);
  const { call } = draw(older);
  const menu = await openPicker(/Fable 5\.2/);
  expect(within(menu).queryByRole("combobox", { name: "Context" })).toBeNull();
  expect(within(menu).queryByRole("combobox", { name: "Speed" })).toBeNull();
  await choose(menu, "Effort", "Max");
  expect(call).toHaveBeenLastCalledWith("env", "m1", { same: false, model: "claude-fable-5-2", reasoning: "max" });
});

/** Her row with a meter from the host, and her compact call. */
const METER: SisterMeter = { usage: { used: 88_400, window: 200_000 }, compact: "now", compacting: false, compactedAt: null };
function drawMeter(meter: SisterMeter | undefined, compact: CompactCall = vi.fn(async () => ({ ok: true })), busy = false) {
  const call = vi.fn(async () => ({ ok: true }));
  const row = (m: SisterMeter | undefined, b = busy) => (
    <TooltipProvider>
      <SisterOptions view={{ ...following, meter: m }} masterId="m1" environmentId="env" call={call} compact={compact} busy={b} />
    </TooltipProvider>
  );
  const r = render(row(meter));
  return { compact, rerender: (next: SisterMeter | undefined, b = busy) => r.rerender(row(next, b)) };
}

it("draws her meter from the host's numbers, and none where the host sent none", () => {
  const { rerender } = drawMeter(METER);
  const meter = screen.getByRole("button", { name: "Context 44% full" });
  expect(meter.textContent).toBe("44%");
  // In her narrow pane the number stays beside the ring: it gives way under 18rem, not a thread row's 25rem.
  expect(meter.querySelector(".tabular-nums")!.className).toContain("@max-[18rem]/composer-bar:hidden");
  expect(meter.querySelector("[data-context-ring]")).not.toBeNull();
  // Before her first reading, and with no window: no ring guessing at a number.
  rerender({ ...METER, usage: null });
  expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
  rerender({ ...METER, usage: { used: 88_400, window: null } });
  expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
  expect(usageOf({ ...METER, usage: { used: 5, window: null } })).toEqual({ used: 5 });
  // A host older than the meter: the row as it was.
  rerender(undefined);
  expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Compact" })).toBeNull();
  expect(screen.getByText("Answers only")).toBeTruthy();
});

it("turns amber near her compaction point, as a thread's meter does", () => {
  drawMeter({ ...METER, usage: { used: 150_000, window: 200_000 } });
  expect(screen.getByRole("button", { name: "Context 75% full" }).getAttribute("data-tone")).toBe("warning");
  // On a 1M window she compacts at 400k, as her master does.
  cleanup();
  drawMeter({ ...METER, usage: { used: 370_000, window: 1_000_000 } });
  expect(screen.getByRole("button", { name: "Context 37% full" }).getAttribute("data-tone")).toBe("warning");
});

it("beside Compact, Answers only gives way to its lock where the percent does, before the model's name is cut", () => {
  drawMeter(METER);
  expect(screen.getByRole("button", { name: "Compact" }).hasAttribute("data-compact-now")).toBe(true);
  expect(screen.getByText("Answers only").className).toContain("in-[[data-composer-bar]:has([data-compact-now])]:@max-[25rem]/composer-bar:sr-only");
});

it("its popover holds her harness's breakdown, read by her master's id while she rests", async () => {
  await menuChunk.load();
  warmMenus();
  link.request.mockImplementation(async (method: string) =>
    method === "sister.context" ? { totalTokens: 88_400, maxTokens: 200_000, percentage: 44, categories: [{ name: "Messages", tokens: 80_100 }, { name: "MCP tools", tokens: 2_900 }], mcpTools: [{ name: "mcp__sister__thread_read", serverName: "sister", tokens: 700 }] } : null,
  );
  drawMeter(METER);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Context 44% full" })));
  const panel = await screen.findByRole("dialog", { name: "Context" });
  expect(link.request).toHaveBeenCalledWith("sister.context", { masterId: "m1" }, expect.anything());
  await within(panel).findByText("Messages");
  expect(panel.textContent).toContain("88K of 200K");
  expect(panel.textContent).toContain("sister/thread_read");
  // The same Compact at its foot.
  expect(within(panel).getByRole("button", { name: "Compact" })).toBeTruthy();
});

it("Compact compacts her now", async () => {
  const { compact } = drawMeter(METER);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Compact" })));
  expect(compact).toHaveBeenCalledTimes(1);
  expect(compact).toHaveBeenCalledWith("env", "m1", false);
});

it("while she answers it queues once, reads queued from the press, and a press takes it back", async () => {
  let settle!: (v: unknown) => void;
  const compact = vi.fn<CompactCall>(() => new Promise((resolve) => (settle = resolve)));
  const { rerender } = drawMeter({ ...METER, compact: "queue" }, compact, true);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Queue compact" })));
  expect(compact).toHaveBeenCalledTimes(1);
  expect(compact).toHaveBeenCalledWith("env", "m1", false);
  // Queued here and not yet held by the host: it says so, and there is nothing to take back yet.
  const waiting = screen.getByRole("button", { name: "Compact queued" }) as HTMLButtonElement;
  expect(waiting.disabled).toBe(true);
  await act(async () => fireEvent.click(waiting));
  expect(compact).toHaveBeenCalledTimes(1);
  // The host holds it: a press takes it back.
  await act(async () => settle({ ok: true }));
  rerender({ ...METER, compact: "queued" }, true);
  const queued = screen.getByRole("button", { name: "Compact queued" }) as HTMLButtonElement;
  expect(queued.disabled).toBe(false);
  await act(async () => fireEvent.click(queued));
  expect(compact).toHaveBeenLastCalledWith("env", "m1", true);
  // At 30% and below a queued one still shows, as in a thread's row.
  rerender({ usage: { used: 20_000, window: 200_000 }, compact: "queued", compacting: false, compactedAt: null }, true);
  expect(screen.getByRole("button", { name: "Compact queued" })).toBeTruthy();
  rerender({ usage: { used: 20_000, window: 200_000 }, compact: "queue", compacting: false, compactedAt: null }, true);
  expect(screen.queryByRole("button", { name: /compact/i })).toBeNull();
});

it("a refused compact says why, and is offered again", async () => {
  const compact = vi.fn<CompactCall>(async () => {
    throw new Error("Her model cannot compact.");
  });
  const { rerender } = drawMeter(METER, compact);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Compact" })));
  await act(async () => {});
  expect(h.toast.error).toHaveBeenCalledWith("She did not compact", { description: "Her model cannot compact." });
  expect(screen.getByRole("button", { name: "Compact" })).toBeTruthy();
  // A queued one the host refuses goes back to the offer.
  h.toast.error.mockClear();
  rerender({ ...METER, compact: "queue" }, true);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Queue compact" })));
  await act(async () => {});
  expect(h.toast.error).toHaveBeenCalledWith("She did not compact", { description: "Her model cannot compact." });
  expect(screen.getByRole("button", { name: "Queue compact" })).toBeTruthy();
});

it("while she compacts the ring is the spinner and no Compact is offered", async () => {
  await tooltipChunk.load();
  warmTooltips();
  drawMeter({ ...METER, compact: null, compacting: true });
  expect(screen.getByRole("status", { name: "Compacting context" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /compact/i })).toBeNull();
});
