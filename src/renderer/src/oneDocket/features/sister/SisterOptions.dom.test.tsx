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
import { omitOf, pickOf, SisterOptions, valuesOf } from "./SisterOptions";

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
vi.mock("../../../lib/connection", () => ({ registry: { primaryEnvironmentId: "env" } }));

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
