// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CATALOG } from "@shared/catalog";
import { FENCE_NO_NETWORK_LINE, FENCE_OFF_RISK_LINE, FENCE_PROVIDERS_LINE, RUN_DEFAULTS, type RunSettings } from "@shared/modelTests";
import type { RunAnswer } from "@shared/contract-modelTests";
import { opensSafely } from "@shared/fileName";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { cancelConfirms, headConfirm } from "../../../chrome/confirmQueue";
import { directory } from "../pages/directory";
import { onModelTestsDoor } from "./door";
import { FIXTURE_CATALOG, FIXTURE_COMPUTERS, fixtureHost, type Moment } from "./fixtures";
import { forgetNames } from "./lineup";
import { ModelsView, type View } from "./Models";
import { holdWords } from "./Running";
import { PREVIEW_IDENTITY } from "./Models.preview";
import { RecordDialog } from "./Record";
import { answerWith, useModelTests } from "./store";

afterEach(() => {
  cleanup();
  answerWith(null);
  forgetNames();
  localStorage.clear();
});

function Live({ view }: { view?: View }) {
  const data = useModelTests();
  return <ModelsView data={data} identity={PREVIEW_IDENTITY} close={() => {}} initial={view} />;
}

function open(moment: Moment, view?: View, his: Partial<RunSettings> = {}) {
  const host = fixtureHost(moment, his);
  const calls = vi.fn(host);
  answerWith(calls);
  render(
    <TooltipProvider>
      <Live view={view} />
    </TooltipProvider>,
  );
  return calls;
}

/** Every name a model goes by: the catalog's ids and labels, and their short forms. */
const MODEL_NAMES = [...Object.values(CATALOG), ...Object.values(FIXTURE_CATALOG)]
  .flatMap((p) => p.models.flatMap((m) => [m.id, m.label, m.label.replace(/^Claude\s+/, "")]))
  // "auto" is a picker's word, not a model's name.
  .filter((name) => name.length > 4);

it("draws an empty suite as one line and one verb", async () => {
  open("empty");
  expect(await screen.findByText("No tests yet")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "New test…" })).toHaveLength(1);
});

it("lists twelve tests to judge and names no model, computer, time or token count before Reveal", async () => {
  open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  await waitFor(() => expect(within(grid).getAllByRole("row")).toHaveLength(13));
  await screen.findByText(/The pricing page now leads/);
  // Everything a reader or a script could read: the words and every attribute but the classes and styles.
  const attributes = Array.from(document.body.querySelectorAll("*")).flatMap((el) =>
    Array.from(el.attributes)
      .filter((a) => a.name !== "class" && a.name !== "style")
      .map((a) => a.value),
  );
  const page = [document.body.textContent ?? "", ...attributes].join("\n");
  for (const name of MODEL_NAMES) expect(page, name).not.toContain(name);
  for (const name of FIXTURE_COMPUTERS) expect(page, name).not.toContain(name);
  expect(document.body.textContent).not.toMatch(/\d+ min\b|tokens/);
  // Nor a way to the record of what an attempt did: the host answers it only after Reveal.
  expect(screen.queryByRole("button", { name: /^What \w did$/ })).toBeNull();
});

it("ranks with the number keys, ties two letters, and keeps each press", async () => {
  const calls = open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  const cell = await within(grid).findByRole("gridcell", { name: /Plan the ticketing move, result A/ });
  act(() => cell.focus());
  fireEvent.click(cell);
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A/ }).tabIndex).toBe(0));
  fireEvent.keyDown(document.activeElement ?? grid, { key: "1" });
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.judge.set", expect.objectContaining({ taskId: "tickets", judgment: expect.objectContaining({ ranks: { A: 1 } }) })));
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  fireEvent.keyDown(grid, { key: "1" });
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.judge.set", expect.objectContaining({ judgment: expect.objectContaining({ ranks: { A: 1, B: 1 } }) })));
  expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result B, ranked 1/ })).toBeTruthy();
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  fireEvent.keyDown(grid, { key: "x" });
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result C, unusable/ })).toBeTruthy());
});

it("says which result did not finish, still without its model", async () => {
  open("failed");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  expect(await within(grid).findByRole("gridcell", { name: /Review the checkout change, result B, did not finish/ })).toBeTruthy();
});

it("holds Reveal until every result is ranked or set aside, then names who made what", async () => {
  const calls = open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  await screen.findByText(/The pricing page now leads/);
  const reveal = screen.getByRole("button", { name: "Reveal" }) as HTMLButtonElement;
  expect(reveal.disabled).toBe(true);
  // Pricing has A 2nd and C 1st: B and D are left.
  fireEvent.click(within(grid).getByRole("gridcell", { name: /Pricing page for the seed shop, result B/ }));
  fireEvent.keyDown(grid, { key: "3" });
  fireEvent.click(within(grid).getByRole("gridcell", { name: /Pricing page for the seed shop, result D/ }));
  fireEvent.keyDown(grid, { key: "x" });
  await waitFor(() => expect((screen.getByRole("button", { name: "Reveal" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.reveal", { runId: "run1", taskId: "pricing" }));
  expect(await screen.findByText("GPT-6.3 Astra")).toBeTruthy();
  expect(screen.getByText("22 min")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next test" })).toBeTruthy();
  // The computer that ran each, once per row; the fourth ran on none the host names, and says none.
  expect(screen.getAllByText(FIXTURE_COMPUTERS[0])).toHaveLength(2);
  expect(screen.getAllByText(FIXTURE_COMPUTERS[1])).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: /^What \w did$/ })).toHaveLength(4);
});

it("opens what a revealed attempt did, and says so when the host kept no record", async () => {
  const calls = open("revealed", "judged");
  fireEvent.click(await screen.findByRole("button", { name: "What C did" }));
  const dialog = await screen.findByRole("dialog", { name: "What C did" });
  expect(await within(dialog).findByText(/Bash: bun run typecheck/)).toBeTruthy();
  expect(calls).toHaveBeenCalledWith("tests.attempt.get", { attemptId: "pricing-C" });
  // The model the letter was, under the title; this test ran with no fence, so it says no more.
  expect(dialog.textContent).toContain("GPT-6.3 Astra");
  expect(dialog.textContent).not.toContain("fenced");
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "What C did" })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "What D did" }));
  expect(await within(await screen.findByRole("dialog", { name: "What D did" })).findByText("No record was kept.")).toBeTruthy();
});

it("says a record's attempt ran fenced, once, under its title", async () => {
  answerWith(fixtureHost("revealed"));
  render(
    <TooltipProvider>
      <RecordDialog letter="B" seat={{ attemptId: "pricing-B", provider: "claude", model: "claude-opus-5-5", reasoning: "high", computer: "Loft box", fenced: true, workedMs: 1, wallMs: 1, tokens: null }} onClose={() => {}} />
    </TooltipProvider>,
  );
  const dialog = await screen.findByRole("dialog", { name: "What B did" });
  expect(within(dialog).getAllByText(/fenced/)).toHaveLength(1);
  expect(within(dialog).getByText("Opus 5.5, fenced")).toBeTruthy();
});

it("shows a run by test and by model, never a test and a model on one row", async () => {
  open("running", "running");
  const tests = await screen.findByRole("heading", { name: "Tests" });
  await screen.findByText("Compare three map libraries");
  const rows = Array.from(document.querySelectorAll("section .grid"));
  expect(rows.length).toBeGreaterThan(12);
  const titles = ["Pricing page for the seed shop", "Compare three map libraries"];
  for (const row of rows) {
    const text = row.textContent ?? "";
    const named = MODEL_NAMES.some((name) => text.includes(name));
    expect(named && titles.some((t) => text.includes(t)), text).toBe(false);
  }
  expect(tests).toBeTruthy();
});

it("goes back and says so when a save fails, and keeps the press on Retry", async () => {
  const host = fixtureHost("twelve");
  let refuse = true;
  const calls = vi.fn((method: string, params: Record<string, unknown>) => (method === "tests.judge.set" && refuse ? Promise.reject(new Error("refused: the box is out of reach")) : host(method, params)));
  answerWith(calls);
  render(
    <TooltipProvider>
      <Live />
    </TooltipProvider>,
  );
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  fireEvent.click(await within(grid).findByRole("gridcell", { name: /Plan the ticketing move, result A, not ranked/ }));
  await screen.findByRole("group", { name: "Rank A" });
  fireEvent.keyDown(grid, { key: "2" });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Not saved");
  expect(alert.textContent).toContain("The box is out of reach");
  expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A, not ranked/ })).toBeTruthy();
  refuse = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A, ranked 2/ })).toBeTruthy());
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("keeps a run of one test blind: its failure is in the count, and its models carry no counts", async () => {
  open("onetest", "running");
  await screen.findByRole("heading", { name: "Models", level: 3 });
  const page = document.body.textContent ?? "";
  // One attempt finished and one did not: two ended, said as one number.
  expect(page).toContain("2 of 4");
  expect(page).not.toMatch(/did not finish/i);
  expect(page).toContain("2 at work");
  const models = screen.getByRole("heading", { name: "Models", level: 3 }).parentElement!;
  expect(models.textContent).toContain("Fable 5.2");
  expect(models.textContent).not.toMatch(/\d of \d/);
});

it("asks before it removes a test", async () => {
  const calls = open("twelve", "tests");
  fireEvent.click(await screen.findByRole("button", { name: /^Plan the ticketing move/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
  await waitFor(() => expect(headConfirm()?.title).toBe("Remove “Plan the ticketing move”?"));
  expect(headConfirm()).toMatchObject({ action: "Remove", danger: true });
  expect(calls.mock.calls.some(([method]) => method === "tests.tasks.remove")).toBe(false);
  cancelConfirms();
});

it("says when a test's results cannot be read, and reads them again on Retry", async () => {
  const host = fixtureHost("twelve");
  let refuse = true;
  answerWith((method, params) => (method === "tests.judge.get" && params.taskId === "pricing" && refuse ? Promise.reject(new Error("refused: the box is out of reach")) : host(method, params)));
  render(
    <TooltipProvider>
      <Live />
    </TooltipProvider>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("These results could not be read");
  expect(alert.textContent).toContain("The box is out of reach");
  refuse = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/The pricing page now leads/)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks before it stops a run", async () => {
  const calls = open("running", "running");
  fireEvent.click(await screen.findByRole("button", { name: "Stop…" }));
  await waitFor(() => expect(headConfirm()?.title).toBe("Stop “Twelve tests, four models”?"));
  expect(headConfirm()).toMatchObject({ action: "Stop", danger: true });
  expect(calls.mock.calls.some(([method]) => method === "tests.run.stop")).toBe(false);
  cancelConfirms();
});

async function newTest(his: Partial<RunSettings> = {}) {
  const calls = open("twelve", "tests", his);
  fireEvent.click((await screen.findAllByRole("button", { name: "New test…" }))[0]!);
  const fence = await screen.findByRole("switch", { name: "Fence attempts" });
  return { calls, fence };
}

it("starts Fence attempts off, and says the risk of that on its line", async () => {
  const { fence } = await newTest();
  expect(fence.getAttribute("aria-checked")).toBe("false");
  expect(screen.getAllByText(FENCE_OFF_RISK_LINE)).toHaveLength(1);
  expect(screen.queryByText(/Allow network/)).toBeNull();
});

it("starts Fence attempts at his default when he turned it on", async () => {
  const { fence } = await newTest({ fenced: true });
  await waitFor(() => expect(fence.getAttribute("aria-checked")).toBe("true"));
  expect(screen.queryByText(FENCE_OFF_RISK_LINE)).toBeNull();
  expect(screen.getByText(new RegExp(`^${FENCE_NO_NETWORK_LINE}`))).toBeTruthy();
});

it("turns the fence on when the brief is pasted in, lets him clear it, and then leaves his choice alone", async () => {
  const { fence } = await newTest();
  const brief = screen.getByLabelText("Brief");
  fireEvent.paste(brief);
  expect(fence.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(fence);
  expect(fence.getAttribute("aria-checked")).toBe("false");
  fireEvent.paste(brief);
  expect(fence.getAttribute("aria-checked")).toBe("false");
});

it("offers every model his rules allow from the catalog, Antigravity's and Muse Code's among them", async () => {
  await newTest();
  for (const name of ["Fable 5.2", "Opus 5.5", "GPT-6.3 Astra", "Muse Wonder 1.0", "Muse Wonder Full 1.0", "Gemini 4 Neon"]) expect(await screen.findByRole("checkbox", { name })).toBeTruthy();
  // Turned off in his rules, and never decided: neither is offered.
  expect(screen.queryByRole("checkbox", { name: "GPT-6.2 Sol" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Sonnet 5.5" })).toBeNull();
  expect(screen.queryByText(FENCE_PROVIDERS_LINE, { exact: false })).toBeNull();
});

it("offers a fenced test only the models a fence holds, and says why on one line", async () => {
  const { fence } = await newTest();
  expect(await screen.findByRole("checkbox", { name: "Gemini 4 Neon" })).toBeTruthy();
  fireEvent.click(fence);
  expect(screen.queryByRole("checkbox", { name: "Gemini 4 Neon" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Muse Wonder Full 1.0" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Fable 5.2" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "GPT-6.3 Astra" })).toBeTruthy();
  expect(screen.getAllByText(FENCE_PROVIDERS_LINE, { exact: false })).toHaveLength(1);
  expect(screen.getByText(`${FENCE_NO_NETWORK_LINE} ${FENCE_PROVIDERS_LINE}`)).toBeTruthy();
});

it("sends fenced with a test, and never network", async () => {
  const calls = open("twelve", "tests");
  fireEvent.click(await screen.findByRole("button", { name: /^Plan the ticketing move/ }));
  const fence = await screen.findByRole("switch", { name: "Fence attempts" });
  expect(fence.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(fence);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.tasks.set", { task: expect.objectContaining({ id: "tickets", fenced: true }) }));
  const sent = calls.mock.calls.find(([method]) => method === "tests.tasks.set")![1].task as Record<string, unknown>;
  expect("network" in sent).toBe(false);
});

it("shows a saved test's own fence, whatever his default is", async () => {
  open("twelve", "tests", { fenced: true });
  fireEvent.click(await screen.findByRole("button", { name: /^Plan the ticketing move/ }));
  expect((await screen.findByRole("switch", { name: "Fence attempts" })).getAttribute("aria-checked")).toBe("false");
});

it("seats only what a fence holds in a run with a fenced test, and says why once", async () => {
  open("twelve", "tests");
  fireEvent.click(await screen.findByRole("checkbox", { name: "Pick Plan the ticketing move" }));
  fireEvent.click(screen.getByRole("button", { name: "Run 1 test…" }));
  const open1 = await screen.findByRole("dialog", { name: "Run 1 test" });
  expect(await within(open1).findByRole("checkbox", { name: "Gemini 4 Neon" })).toBeTruthy();
  expect(within(open1).queryByText(FENCE_PROVIDERS_LINE)).toBeNull();
  fireEvent.click(within(open1).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Run 1 test" })).toBeNull());
  // The refund reply is fenced: with it ticked the run seats Claude Code's and Codex's models alone.
  fireEvent.click(screen.getByRole("checkbox", { name: "Pick Reply to a refund request" }));
  fireEvent.click(screen.getByRole("button", { name: "Run 2 tests…" }));
  const sheet = await screen.findByRole("dialog", { name: "Run 2 tests" });
  expect(await within(sheet).findByRole("checkbox", { name: "Fable 5.2" })).toBeTruthy();
  expect(within(sheet).queryByRole("checkbox", { name: "Gemini 4 Neon" })).toBeNull();
  // One line, and it names the test that is fenced.
  expect(within(sheet).getAllByText(/Claude Code and Codex alone/)).toHaveLength(1);
  expect(within(sheet).getByText("\u201cReply to a refund request\u201d is fenced, so this run takes Claude Code and Codex alone.")).toBeTruthy();
});

it("says his settings could not be read, with Retry, in the popover and on a new test's switch; never bones for good, never off by guess", async () => {
  const host = fixtureHost("twelve", { fenced: true });
  let down = true;
  const calls = vi.fn((method: string, params: Record<string, unknown>) => (method === "tests.settings.get" && down ? Promise.reject(new Error("the box is out of reach")) : host(method, params)));
  answerWith(calls);
  render(
    <TooltipProvider>
      <Live view="tests" />
    </TooltipProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Test settings" }));
  expect(await screen.findByText("The settings could not be read.")).toBeTruthy();
  expect(screen.queryByRole("switch", { name: "Fence new tests" })).toBeNull();
  // A new test's switch is not drawn off by guess: his default is on, and the dialog says it could not be read.
  fireEvent.click((await screen.findAllByRole("button", { name: "New test…" }))[0]!);
  expect(await screen.findByText("Your default for the fence could not be read.")).toBeTruthy();
  expect(screen.queryByRole("switch", { name: "Fence attempts" })).toBeNull();
  expect(screen.queryByText(FENCE_OFF_RISK_LINE)).toBeNull();
  down = false;
  fireEvent.click(within(screen.getByRole("dialog", { name: "New test" })).getByRole("button", { name: "Retry" }));
  const fence = await screen.findByRole("switch", { name: "Fence attempts" });
  expect(fence.getAttribute("aria-checked")).toBe("true");
});

it("keeps his default for new tests from the header's settings", async () => {
  const calls = open("twelve", "tests");
  fireEvent.click(await screen.findByRole("button", { name: "Test settings" }));
  const fence = await screen.findByRole("switch", { name: "Fence new tests" });
  expect(fence.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(fence);
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.settings.set", { settings: { fenced: true } }));
  await waitFor(() => expect(screen.getByRole("switch", { name: "Fence new tests" }).getAttribute("aria-checked")).toBe("true"));
  // The risk is said once, on the test's own switch: the settings say no more.
  expect(screen.queryByText(FENCE_OFF_RISK_LINE)).toBeNull();
});

it("says a run waits for a computer that is away", async () => {
  expect(holdWords({ why: "computer" }, { run: { lineup: [] } as never })).toBe("for a computer that is away");
  open("away", "running");
  const detail = await screen.findByText("for a computer that is away");
  expect(detail.parentElement?.textContent?.replace(/\s+/g, " ")).toMatch(/Waiting ?for a computer that is away/);
});

it("is listed under Pages only while a view answers the door", () => {
  const ids = () => directory(false, true, false).flatMap((g) => g.items.map((i) => i.id));
  expect(ids()).not.toContain("modelTests");
  const off = onModelTestsDoor(() => {});
  expect(ids()).toContain("modelTests");
  off();
  expect(ids()).not.toContain("modelTests");
});

/** One test by six models, three at work and three waiting, as a start of his answers (Dec 22). */
const SIX = [["claude", "claude-fable-5-2"], ["claude", "claude-opus-5-6"], ["claude", "claude-opus-5-5"], ["claude", "muse-wonder-1.0"], ["codex", "gpt-6.3-astra"], ["antigravity", "gemini-4-neon"]].map(([provider, model]) => ({ provider: provider!, model: model!, reasoning: "high" as const }));
async function startSix(start: (answer: RunAnswer) => Promise<unknown>) {
  const run = { id: "six", title: "1 task by 6 models", taskIds: ["made0"], lineup: SIX, settings: RUN_DEFAULTS, state: "running", skipped: [], roomAtStart: {}, createdAt: 1, endedAt: null } as RunAnswer["run"];
  const seats = SIX.map((seat, i) => ({ seat, total: 1, done: 0, failed: 0, live: i < 3 ? 1 : 0, waiting: i < 3 ? 0 : 1, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null }));
  const answer: RunAnswer = { run, progress: { blind: true, total: 6, done: 0, failed: 0, live: 3, waiting: 3, minutesLeft: null, seats }, tasks: [{ taskId: "made0", title: "Plan page", total: 6, done: 0, failed: 0, live: 3, waiting: 3 }], hold: { why: "at-once" } };
  const host = fixtureHost("empty");
  let began = false;
  answerWith(async (method, params) => {
    if (method === "tests.run.start") {
      const said = await start(answer);
      began = true;
      return said;
    }
    // The list of runs is slow: the page does not wait on it to show the start.
    if (method === "tests.run.list" && began) return new Promise(() => {});
    if (method === "tests.run.get") return answer;
    return host(method, params);
  });
  render(
    <TooltipProvider>
      <Live />
    </TooltipProvider>,
  );
  await screen.findByText("No tests yet");
  fireEvent.click(screen.getByRole("button", { name: "New test…" }));
  const dialog = await screen.findByRole("dialog", { name: "New test" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Plan page" } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Brief" }), { target: { value: "Draw it." } });
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Kind of work" }));
  const web = await screen.findByRole("option", { name: "Web screen" });
  await act(async () => {
    fireEvent.pointerDown(web, { pointerType: "mouse" });
    fireEvent.click(web);
  });
  await within(dialog).findByText("Gemini 4 Neon");
  await waitFor(() => expect((within(dialog).getByRole("button", { name: "Start test" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(within(dialog).getByRole("button", { name: "Start test" }));
}

it("shows a start as a run at work the moment it is answered, every model by its name", async () => {
  await startSix(async (answer) => answer);
  expect((await screen.findAllByRole("tab", { name: /^Running/, selected: true })).length).toBeGreaterThan(0);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("0 of 6 done")).toBeTruthy();
  // Three at work of the three he allows is work, not a wait.
  expect(screen.queryByText(/As many at once/)).toBeNull();
  for (const name of ["Fable 5.2", "Opus 5.6", "Opus 5.5", "Muse Wonder 1.0", "GPT-6.3 Astra", "Gemini 4 Neon"]) expect(await screen.findByText(name)).toBeTruthy();
});

it("says whole why a test did not start, and keeps what he wrote", async () => {
  const why = "Plan page: GPT-6.3 Astra is not signed in on this Mac, and no other computer of yours that is awake runs it";
  await startSix(async () => {
    throw new Error(`refused: ${why}`);
  });
  const line = await screen.findByText(why);
  expect(line.closest("[data-footer-note]")).toBeNull();
  expect((screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement).value).toBe("Plan page");
});

// ── what an attempt made ───────────────────────────────────────────────

const frames = () => Array.from(document.querySelectorAll("iframe"));
/** A page's own word to its frame, as its script posts it. */
const says = (frame: HTMLIFrameElement, method: string, params?: object) =>
  act(() => void window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { jsonrpc: "2.0", method, params } })));

async function onAuction(letter = "A") {
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  fireEvent.click(await within(grid).findByRole("gridcell", { name: new RegExp(`Auction house menu, result ${letter}`) }));
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: new RegExp(`Auction house menu, result ${letter}`) }).tabIndex).toBe(0));
  return grid;
}

it("opens a result that made a page on the page it showed last, in the fenced frame, and names nobody", async () => {
  open("twelve");
  await onAuction();
  await waitFor(() => expect(frames()).toHaveLength(1));
  const [frame] = frames();
  expect(frame!.getAttribute("src")).toContain("Auction%20house.html");
  expect(frame!.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  expect(screen.getByRole("tab", { name: "Pages" }).getAttribute("aria-selected")).toBe("true");
  const page = document.body.innerHTML;
  for (const name of [...MODEL_NAMES, ...FIXTURE_COMPUTERS]) expect(page, name).not.toContain(name);
  // The page says it was kept from the web.
  says(frame!, "ui/notifications/size-changed", { height: 700 });
  expect(screen.queryByText(/come from the web/)).toBeNull();
  says(frame!, "tc/judge-web");
  expect(screen.getByText(/come from the web/)).toBeTruthy();
});

it("keeps the part he chose from letter to letter, and falls back where a result has none", async () => {
  open("twelve");
  const grid = await onAuction();
  fireEvent.click(screen.getByRole("tab", { name: /Files/ }));
  expect(await screen.findByText("src/AuctionMenu.java")).toBeTruthy();
  expect(screen.getByText("3 more not listed")).toBeTruthy();
  // A run from before files were kept says so, once.
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect(await screen.findByText("Its files were not kept.")).toBeTruthy();
  // One file alone is open as it stands; D made nothing, so its reply is all there is.
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect(await screen.findByText(/A short answer in a file/)).toBeTruthy();
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect(await screen.findByText("Added the pricing page.")).toBeTruthy();
  expect(screen.queryByRole("tab", { name: /Files/ })).toBeNull();
});

it("opens a kind that only shows, and only reveals one that could run or lists one not kept", async () => {
  open("twelve");
  await onAuction();
  fireEvent.click(screen.getByRole("tab", { name: /Files/ }));
  const row = async (name: string) => (await screen.findByText(name)).closest<HTMLElement>(".min-h-10")!;
  expect(within(await row("plan.pdf")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open", "Open containing folder"]);
  expect(within(await row("auction.jar")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Open containing folder"]);
  expect(within(await row("walkthrough.mov")).getByText("Not kept")).toBeTruthy();
  expect(within(await row("walkthrough.mov")).queryByRole("button")).toBeNull();
  expect(["plan.pdf", "sheet.xlsx", "auction.jar", "run.command", "setup.sh", "a.pdf.exe", "macro.docm", "page.html"].map(opensSafely)).toEqual([true, true, false, false, false, false, false, false]);
});

it("shows pages large: letters turn by the arrows, ranks by the number keys, and one seen stays drawn", async () => {
  const calls = open("twelve");
  await onAuction();
  fireEvent.click(await screen.findByRole("button", { name: "Open large" }));
  const dialog = await screen.findByRole("dialog");
  expect(frames()).toHaveLength(1);
  const first = frames()[0]!;
  fireEvent.keyDown(document.activeElement && dialog.contains(document.activeElement) ? document.activeElement : dialog.querySelector("[tabindex='-1']")!, { key: "ArrowRight" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "B" }).getAttribute("aria-pressed")).toBe("true"));
  expect(frames()).toHaveLength(2);
  expect(first.closest(".hidden")).toBeTruthy();
  fireEvent.keyDown(dialog.querySelector("[tabindex='-1']")!, { key: "2" });
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.judge.set", expect.objectContaining({ taskId: "auction", judgment: expect.objectContaining({ ranks: { A: 1, B: 2, D: 3 } }) })));
  // An arrow the page did not use turns the letter only when he pressed it there; a page cannot rank itself.
  const second = frames()[1]!;
  says(second, "tc/judge-key", { key: "ArrowLeft" });
  expect(within(dialog).getByRole("button", { name: "B" }).getAttribute("aria-pressed")).toBe("true");
  act(() => second.focus());
  says(second, "tc/judge-key", { key: "1" });
  says(second, "tc/judge-key", { key: "ArrowLeft" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "A" }).getAttribute("aria-pressed")).toBe("true"));
  expect(first.closest(".hidden")).toBeNull();
  expect(calls.mock.calls.filter(([method]) => method === "tests.judge.set")).toHaveLength(1);
});
